/**
 * Certification scope for a generated session (flowgen): the session's own flows are the plan,
 * an unrunnable one is a named blocker, and the engine catalogue's flow blockers do not apply.
 */
import { certificationScope, declarationOf, generatedFlowsOf } from "../plan";
import type { FdCertificationPlan, FdJudgeKit } from "../engine";
import type { FdFlowVerdict } from "../judge";

const participant = { role: "DEPOSIT_ISSUER", subscriberId: "iss.example", actionGroups: ["BOOKING"], capabilities: { etbCheckSupported: false } };
const session = {
  fdDeclaration: { participant, schemes: [] },
  fdFlowgen: {
    plan: [
      { flowId: "fdg_booking", name: "Booking", runnable: true, waitsOn: [] },
      { flowId: "fdg_refuse_ttl", name: "A message past its ttl must be refused", runnable: true, waitsOn: [] },
      { flowId: "fdg_resume", name: "Investor leaves midway, then resumes", runnable: false, waitsOn: ["engine.resume"] },
    ],
  },
  flowConfigs: { fdg_booking: {}, fdg_refuse_ttl: {} },
};
const plan = (blockers: string[]): FdCertificationPlan =>
  ({ requirementIds: ["REQ-1", "REQ-2"], flows: ["fd_booking"], missingFlows: ["fd_answer_times"], gaps: [], blockers, certifiable: blockers.length === 0 }) as unknown as FdCertificationPlan;
const verdict = (flowId: string, v: "PASS" | "FAIL" = "PASS") => ({ flowId, verdict: v }) as unknown as FdFlowVerdict;
const kit = {} as FdJudgeKit;

describe("certification scope of a generated session", () => {
  it("reads the declaration's participant and the generated flows", () => {
    expect(declarationOf(session)).toEqual({ source: "session", declaration: participant });
    expect(generatedFlowsOf(session)?.map((f) => [f.flowId, f.runnable])).toEqual([
      ["fdg_booking", true],
      ["fdg_refuse_ttl", true],
      ["fdg_resume", false],
    ]);
    expect(generatedFlowsOf({ flowConfigs: {} })).toBeUndefined();
  });

  it("requires every generated flow; an unrunnable one blocks, naming what it waits on", () => {
    let seen: unknown;
    const scope = certificationScope(
      kit,
      "DEPOSIT_ISSUER" as never,
      { sessionDetails: session, flowMap: { fdg_booking: "t1", fdg_refuse_ttl: "t2" }, requestedFlows: ["fdg_booking", "fdg_refuse_ttl"] },
      [verdict("fdg_booking"), verdict("fdg_refuse_ttl")],
      () => [],
      (d) => {
        seen = d;
        return plan(["flow(s) not available: fd_answer_times", "1 in-scope requirement(s) no runnable flow covers: REQ-9"]);
      },
    );
    expect(seen).toEqual(participant);
    expect(scope.flows).toEqual([
      { flowId: "fdg_booking", name: "Booking", status: "JUDGED", verdict: "PASS" },
      { flowId: "fdg_refuse_ttl", name: "A message past its ttl must be refused", status: "JUDGED", verdict: "PASS" },
      { flowId: "fdg_resume", name: "Investor leaves midway, then resumes", status: "NOT_RUNNABLE", waitsOn: ["engine.resume"] },
    ]);
    // The catalogue's fixed-flow blockers are gone; the unrunnable generated flow is the one blocker.
    expect(scope.blockers).toEqual(["the plan needs flow fdg_resume (Investor leaves midway, then resumes), which cannot be run on the workbench yet (waits on engine.resume)"]);
    expect(scope.full).toBe(false);
    expect(scope.requirementIds).toEqual(["REQ-1", "REQ-2"]);
  });

  it("a generated flow not run is a blocker; with all runnable and run, the scope is full", () => {
    const allRunnable = { ...session, fdFlowgen: { plan: session.fdFlowgen.plan.slice(0, 2) } };
    const partial = certificationScope(kit, "DEPOSIT_ISSUER" as never, { sessionDetails: allRunnable, flowMap: { fdg_booking: "t1" }, requestedFlows: ["fdg_booking"] }, [verdict("fdg_booking")], () => [], () => plan([]));
    expect(partial.flows.find((f) => f.flowId === "fdg_refuse_ttl")?.status).toBe("NOT_STARTED");
    expect(partial.full).toBe(false);

    const full = certificationScope(
      kit,
      "DEPOSIT_ISSUER" as never,
      { sessionDetails: allRunnable, flowMap: { fdg_booking: "t1", fdg_refuse_ttl: "t2" }, requestedFlows: ["fdg_booking", "fdg_refuse_ttl"] },
      [verdict("fdg_booking"), verdict("fdg_refuse_ttl")],
      () => [],
      () => plan(["declaration: something the NP must fix"]),
    );
    // A declaration blocker from the engine still applies to a generated session.
    expect(full.blockers).toEqual(["plan: declaration: something the NP must fix"]);
    expect(full.flows.every((f) => f.status === "JUDGED")).toBe(true);
  });
});
