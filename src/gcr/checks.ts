import {
  GcrCaseInput,
  GcrCaseResult,
  GcrCheck,
  GcrContext,
  GcrPayload,
  GcrRun,
  GcrStep,
} from "./types";

/** "GCR_B08A_PAGES_AUTO_TRUE" -> "B08A" */
export const caseKey = (flowId: string) =>
  /^GCR_([SB]\d+[A-Z]?)_/.exec(flowId)?.[1] ?? "";

const lastPayload = (step?: GcrStep): GcrPayload | undefined =>
  step?.payloads[step.payloads.length - 1];

const responseBody = (payload: GcrPayload) =>
  payload.response?.response ?? payload.response ?? {};

export const isAck = (payload: GcrPayload) => {
  const body = responseBody(payload);
  return body?.message?.ack?.status === "ACK" && !body?.error;
};

const nackReason = (payload: GcrPayload) => {
  const error = responseBody(payload)?.error;
  if (!error) return "no ACK in the response";
  const text = String(error.message ?? error.code ?? "NACK").replace(/[#*\n]+/g, " ").trim();
  return text.length > 300 ? `${text.slice(0, 300)}...` : text;
};

const providersOf = (payload?: GcrPayload): any[] =>
  payload?.request?.message?.catalog?.["bpp/providers"] ?? [];

/** Whether timestamp a is earlier than b, compared as instants (precision and offsets may differ). */
const isEarlier = (a?: string, b?: string) => {
  const ta = Date.parse(a ?? "");
  const tb = Date.parse(b ?? "");
  return Number.isFinite(ta) && Number.isFinite(tb) && ta < tb;
};

const providerIds = (payload?: GcrPayload): string[] =>
  providersOf(payload).map((p) => p?.id).filter(Boolean);

const tagValue = (payload: GcrPayload | undefined, tag: string, key: string) => {
  const tags: any[] = payload?.request?.message?.intent?.tags ?? [];
  const list: any[] = tags.find((t) => t?.code === tag)?.list ?? [];
  return list.find((entry) => entry?.code === key)?.value as string | undefined;
};

const hasTag = (payload: GcrPayload | undefined, tag: string) =>
  (payload?.request?.message?.intent?.tags ?? []).some(
    (t: any) => t?.code === tag && Array.isArray(t.list) && t.list.length > 0
  );

/** Collects the checks of one case. */
class Checks {
  readonly list: GcrCheck[] = [];
  constructor(
    readonly run: GcrRun,
    readonly ctx: GcrContext
  ) {}

  add(name: string, passed: boolean, detail?: string) {
    this.list.push({ name, passed, ...(passed || !detail ? {} : { detail }) });
  }

  step(actionId: string) {
    return this.run.steps.find((s) => s.actionId === actionId);
  }

  /** The payload of a step, or a failed check saying it never arrived. */
  payload(actionId: string): GcrPayload | undefined {
    return lastPayload(this.step(actionId));
  }

  bapIdIs(actionId: string, expected: string, who: string) {
    const actual = this.payload(actionId)?.request?.context?.bap_id;
    this.add(
      `${actionId}: context.bap_id is the ${who}`,
      actual === expected,
      `expected ${expected}, got ${actual ?? "nothing"}`
    );
  }

  hasCatalogue(actionId: string) {
    const providers = providersOf(this.payload(actionId));
    this.add(
      `${actionId}: carries at least one provider`,
      providers.length > 0,
      "message.catalog.bpp/providers is empty"
    );
  }

  catalogFull(auto?: "true" | "false") {
    const value = tagValue(this.payload("search"), "catalog_full", "auto");
    this.add(
      auto
        ? `search: catalog_full tag has auto=${auto}`
        : "search: catalog_full tag has auto set to true or false",
      auto ? value === auto : value === "true" || value === "false",
      `auto is ${value ?? "missing"}`
    );
  }

  incrementalSubscription() {
    const value = tagValue(this.payload("search_inc"), "catalog_inc", "mode");
    this.add(
      "search: catalog_inc tag has mode=start",
      value === "start",
      `mode is ${value ?? "missing"}`
    );
  }

  bppIdPresent() {
    const bppId = this.payload("search")?.request?.context?.bpp_id;
    this.add("search: context.bpp_id names the seller app", Boolean(bppId), "context.bpp_id is missing");
  }
}

const isNpStep = (step: GcrStep, ctx: GcrContext) =>
  step.owner === (ctx.role === "seller" ? "BPP" : "BAP");

/** A step where the participant is asked to send something GCR must reject. */
const expectsNack = (step: GcrStep) => step.actionId.endsWith("_invalid");

/** Checks every case shares: the steps ran, were signed and got the expected ACK. */
const commonChecks = (c: Checks) => {
  const np = c.ctx.role === "seller" ? "seller app" : "buyer app";
  const pending = c.run.steps.filter((s) => s.status !== "COMPLETE" || !s.payloads.length);
  c.add(
    "Every step of the case completed",
    pending.length === 0,
    `not completed: ${pending.map((s) => s.actionId).join(", ")}`
  );

  for (const step of c.run.steps) {
    const payload = lastPayload(step);
    if (!payload) continue;
    if (!isNpStep(step, c.ctx)) {
      c.add(`${step.actionId}: ACKed by the ${np}`, isAck(payload), nackReason(payload));
      continue;
    }
    c.add(
      `${step.actionId}: signed with an Authorization header`,
      Boolean(payload.headers?.authorization?.[0]),
      "no Authorization header"
    );
    if (expectsNack(step)) {
      c.add(
        `${step.actionId}: rejected by GCR with a NACK`,
        !isAck(payload),
        "the payload was valid, so GCR ACKed it"
      );
    } else {
      // GCR ACKs only what passes the schema, the domain rules and the signature check
      c.add(`${step.actionId}: accepted by GCR`, isAck(payload), nackReason(payload));
    }
  }
};

const sellerFullCatalogue = (c: Checks) => {
  c.bapIdIs("on_search", c.ctx.gcrSubscriberId, "GCR");
  c.hasCatalogue("on_search");
};

/** The run of another case of the session, e.g. S1 as the baseline catalogue. */
const runOf = (ctx: GcrContext, key: string) =>
  Object.entries(ctx.runs).find(([flowId]) => caseKey(flowId) === key)?.[1];

const namesProvider = (entry: any, ids: string[]) =>
  ids.some((id) => entry?.id === id || String(entry?.path ?? "").includes(`'${id}'`));

const CASE_CHECKS: Record<string, (c: Checks) => void> = {
  S01: sellerFullCatalogue,

  S02: (c) => {
    sellerFullCatalogue(c);
    const specific = "on_search_buyer_specific";
    c.bapIdIs(specific, c.ctx.testBuyerId, "test buyer app");
    c.hasCatalogue(specific);
    const generic = c.payload("on_search")?.request?.context?.timestamp;
    const buyer = c.payload(specific)?.request?.context?.timestamp;
    c.add(
      "The buyer-specific catalogue comes after the generic one",
      isEarlier(generic, buyer),
      `generic at ${generic ?? "-"}, buyer-specific at ${buyer ?? "-"}`
    );
  },

  S03: (c) => {
    const pull = c.ctx.pull;
    const mine = Boolean(pull && pull.transactionId === c.run.transactionId);
    if (mine && pull!.simulated) {
      c.add("Pull request: simulated by the workbench in testing mode, so the request and its signature were not tested", true);
      sellerFullCatalogue(c);
      return;
    }
    c.add(
      "The seller app started the case with an on-demand pull request",
      mine,
      "no pull request was recorded for this run"
    );
    c.add("Pull request: signature is valid", mine && pull!.signatureValid, "signature not verified");
    c.add(
      "Pull request: body has the session's domain and a valid city, if any",
      mine && pull!.errors.length === 0,
      pull?.errors.join("; ")
    );
    sellerFullCatalogue(c);
  },

  S04: () => undefined,

  S05: (c) => {
    const step = "on_search_inc";
    c.bapIdIs(step, c.ctx.gcrSubscriberId, "GCR");
    c.hasCatalogue(step);
    const items = providersOf(c.payload(step)).flatMap((p) => p?.items ?? []);
    c.add(`${step}: carries a modified or added item`, items.length > 0, "no provider has items");
  },

  S06: (c) => {
    const step = "on_search_inc_new_provider";
    c.bapIdIs(step, c.ctx.gcrSubscriberId, "GCR");
    const baseline = runOf(c.ctx, "S01");
    const known = providerIds(lastPayload(baseline?.steps.find((s) => s.actionId === "on_search")));
    if (!known.length) {
      c.add(`${step}: carries a provider that was not in the S1 catalogue`, false, "run S1 first: its catalogue is the baseline");
      return;
    }
    const added = providerIds(c.payload(step)).filter((id) => !known.includes(id));
    c.add(
      `${step}: carries a provider that was not in the S1 catalogue`,
      added.length > 0,
      `every provider was already in S1 (${known.join(", ")})`
    );
  },

  S07: (c) => {
    sellerFullCatalogue(c);
    const invalid = c.payload("on_search_invalid")?.request?.context?.timestamp;
    const valid = c.payload("on_search")?.request?.context?.timestamp;
    c.add(
      "The valid on_search follows the rejected one",
      isEarlier(invalid, valid),
      `rejected at ${invalid ?? "-"}, valid at ${valid ?? "-"}`
    );
  },

  S08: sellerFullCatalogue,
  S09: sellerFullCatalogue,

  B01: (c) => {
    const context = c.payload("search")?.request?.context;
    c.add("search: context.city is set", Boolean(context?.city), "context.city is missing");
  },

  B02: (c) => c.incrementalSubscription(),
  B03: (c) => c.incrementalSubscription(),

  B04: (c) => {
    const served = providersOf(c.payload("on_search"));
    // the catalogue GCR serves here has a provider without locations
    const broken = served.filter((p) => !p?.locations?.length).map((p) => p.id);
    // catalog_rejection is the domain's: its errors sit under message or at the top
    const rejection = c.payload("catalog_rejection")?.request;
    const errors: any[] = rejection?.message?.errors ?? rejection?.errors ?? [];
    c.add("catalog_rejection: errors lists the rejection", errors.length > 0, "errors is empty");
    c.add(
      `catalog_rejection: names the provider with the error (${broken.join(", ") || "none served"})`,
      errors.some((e) => namesProvider(e, broken)),
      `paths: ${errors.map((e) => e?.path).join(", ") || "none"}`
    );
  },

  B06: (c) => c.catalogFull(),
  B07: (c) => c.catalogFull("false"),
  B08A: (c) => c.catalogFull("true"),

  B08B: (c) => {
    c.bppIdPresent();
    const asked = c.payload("search")?.request?.message?.intent?.provider?.id;
    c.add("search: message.intent.provider.id names the provider", Boolean(asked), "provider.id is missing");
    const served = providerIds(c.payload("on_search"));
    c.add(
      "search: the provider is one GCR listed",
      Boolean(asked) && served.includes(asked),
      `asked for ${asked ?? "nothing"}, GCR has ${served.join(", ") || "none"}`
    );
  },

  B09: (c) => {
    c.bppIdPresent();
    c.catalogFull("true");
  },

  B10: (c) => {
    const search = c.payload("search");
    c.add("search: has no context.city", !search?.request?.context?.city, `city is ${search?.request?.context?.city}`);
    c.add("search: carries the bap_features tag", hasTag(search, "bap_features"), "bap_features tag is missing or empty");
  },
};

export const evaluateCase = (input: GcrCaseInput, ctx: GcrContext): GcrCaseResult => {
  const run = ctx.runs[input.flowId];
  if (!run) {
    return { ...input, status: "NOT_RUN", checks: [], failed: [] };
  }
  const checks = new Checks(run, ctx);
  commonChecks(checks);
  const caseChecks = CASE_CHECKS[caseKey(input.flowId)];
  if (caseChecks) {
    caseChecks(checks);
  } else {
    checks.add("The case has GCR checks", false, `no checks are defined for ${input.flowId}`);
  }
  const failed = checks.list
    .filter((check) => !check.passed)
    .map((check) => (check.detail ? `${check.name} (${check.detail})` : check.name));
  return {
    ...input,
    status: failed.length ? "FAIL" : "PASS",
    transactionId: run.transactionId,
    checks: checks.list,
    failed,
  };
};

/** Compliant when there is at least one mandatory case and every mandatory case passed. */
export const verdictOf = (cases: GcrCaseResult[]) => {
  const mandatory = cases.filter((c) => c.mandatory);
  return mandatory.length > 0 && mandatory.every((c) => c.status === "PASS")
    ? ("COMPLIANT" as const)
    : ("NOT_COMPLIANT" as const);
};
