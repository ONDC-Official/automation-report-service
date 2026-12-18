import { fetchPayloads, fetchSessionDetails } from "../services/dbService";
import { ReportService } from "../services/reportService";
import { evaluateCase, verdictOf } from "./checks";
import {
  GcrCaseInput,
  GcrContext,
  GcrEvaluation,
  GcrPayload,
  GcrPullEvidence,
  GcrRole,
  GcrRun,
} from "./types";

export interface GcrEvaluateInput {
  sessionId: string;
  role: GcrRole;
  gcrSubscriberId: string;
  testBuyerId: string;
  pull?: GcrPullEvidence | null;
  cases: GcrCaseInput[];
}

const parseHeaders = (raw: unknown): Record<string, string[]> => {
  if (raw && typeof raw === "object") return raw as Record<string, string[]>;
  try {
    return JSON.parse(String(raw || "{}"));
  } catch {
    return {};
  }
};

/** Flow states and stored payloads, joined into one run per case. */
export const buildRuns = (
  flowMap: Record<string, string>,
  states: Record<string, any>,
  payloads: Record<string, any[]>
): Record<string, GcrRun> => {
  const runs: Record<string, GcrRun> = {};
  for (const [flowId, state] of Object.entries(states)) {
    if (!state?.sequence) continue;
    const stored = new Map((payloads[flowId] ?? []).map((p) => [p.payloadId, p]));
    runs[flowId] = {
      transactionId: flowMap[flowId],
      steps: state.sequence.map((step: any) => ({
        actionId: step.actionId,
        owner: step.owner,
        status: step.status,
        payloads: (step.payloads?.payloads ?? [])
          .map((entry: any) => stored.get(entry?.payloadId))
          .filter(Boolean)
          .map(
            (p: any): GcrPayload => ({
              request: p.jsonRequest,
              response: p.jsonResponse,
              headers: parseHeaders(p.reqHeader),
              createdAt: p.createdAt,
            })
          ),
      })),
    };
  }
  return runs;
};

/** The ID the participant used in its own calls. */
const npSubscriberIdOf = (role: GcrRole, runs: Record<string, GcrRun>) => {
  const owner = role === "seller" ? "BPP" : "BAP";
  const field = role === "seller" ? "bpp_id" : "bap_id";
  for (const run of Object.values(runs)) {
    for (const step of run.steps) {
      const id = step.owner === owner && step.payloads[0]?.request?.context?.[field];
      if (id) return id as string;
    }
  }
  return undefined;
};

export const evaluateRuns = (input: GcrEvaluateInput, runs: Record<string, GcrRun>): GcrEvaluation => {
  const ctx: GcrContext = {
    role: input.role,
    gcrSubscriberId: input.gcrSubscriberId,
    testBuyerId: input.testBuyerId,
    pull: input.pull,
    runs,
  };
  const cases = input.cases.map((c) => evaluateCase(c, ctx));
  const times = Object.values(runs)
    .flatMap((run) => run.steps.flatMap((step) => step.payloads.map((p) => p.createdAt)))
    .filter((t): t is string => Boolean(t))
    .sort();
  return {
    verdict: verdictOf(cases),
    evaluatedAt: new Date().toISOString(),
    npSubscriberId: npSubscriberIdOf(input.role, runs),
    startedAt: times[0],
    endedAt: times[times.length - 1],
    cases,
  };
};

export const evaluateGcrSession = async (input: GcrEvaluateInput): Promise<GcrEvaluation> => {
  const session = await fetchSessionDetails(input.sessionId);
  const flowMap: Record<string, string> = session?.flowMap ?? {};
  const started = input.cases.map((c) => c.flowId).filter((flowId) => flowMap[flowId]);

  const reports = new ReportService();
  const states = await reports.fetchCurrentStates(input.sessionId, started, flowMap);
  const payloads = await fetchPayloads(reports.buildPayloadIdsFromStates(states));
  return evaluateRuns(input, buildRuns(flowMap, states, payloads));
};
