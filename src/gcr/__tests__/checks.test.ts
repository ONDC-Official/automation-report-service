import { caseKey, evaluateCase, verdictOf } from "../checks";
import { evaluateRuns } from "../evaluate";
import { gcrReportSection } from "../reportTemplate";
import { GcrCaseInput, GcrContext, GcrRun } from "../types";
import recorded from "./recordedRuns.json";

// Runs recorded from a local session against the stub seller and buyer apps
// (scripts/gcr-e2e.js), with catalogues cut down to IDs.
const RUNS = recorded as unknown as Record<string, GcrRun>;
const clone = <T>(value: T): T => JSON.parse(JSON.stringify(value));

const GCR_ID = "workbench.localhost";
const TEST_BUYER = "gcr-test-buyer.localhost:4705";

const flowOf = (key: string) => Object.keys(RUNS).find((flowId) => caseKey(flowId) === key)!;
const caseOf = (flowId: string): GcrCaseInput => ({
  flowId,
  caseId: caseKey(flowId),
  title: flowId,
  mandatory: true,
});

const context = (role: "seller" | "buyer", runs = RUNS): GcrContext => ({
  role,
  gcrSubscriberId: GCR_ID,
  testBuyerId: TEST_BUYER,
  pull: {
    signatureValid: true,
    errors: [],
    transactionId: RUNS[flowOf("S03")].transactionId,
  },
  runs,
});

const roleOf = (flowId: string) => (caseKey(flowId).startsWith("S") ? "seller" : "buyer");

/** Evaluates one case after changing its recorded run. */
const evaluateWith = (key: string, change: (run: GcrRun) => void, ctxChange?: (ctx: GcrContext) => void) => {
  const flowId = flowOf(key);
  const runs = clone(RUNS);
  change(runs[flowId]);
  const ctx = context(roleOf(flowId), runs);
  ctxChange?.(ctx);
  return evaluateCase(caseOf(flowId), ctx);
};

const request = (run: GcrRun, actionId: string) =>
  run.steps.find((s) => s.actionId === actionId)!.payloads[0].request;

describe("GCR checks on a recorded compliant run", () => {
  it("covers all 19 cases", () => {
    expect(Object.keys(RUNS)).toHaveLength(19);
  });

  it.each(Object.keys(RUNS))("passes %s", (flowId) => {
    const result = evaluateCase(caseOf(flowId), context(roleOf(flowId)));
    expect(result.failed).toEqual([]);
    expect(result.status).toBe("PASS");
    expect(result.transactionId).toBe(RUNS[flowId].transactionId);
  });
});

describe("GCR checks catch what the sheet asks for", () => {
  it("reports a case that never ran as NOT_RUN", () => {
    const result = evaluateCase(caseOf("GCR_S01_GENERIC_FULL_CATALOG"), context("seller", {}));
    expect(result.status).toBe("NOT_RUN");
  });

  it("fails a case with a step still pending", () => {
    const result = evaluateWith("S01", (run) => {
      run.steps[1].status = "LISTENING";
      run.steps[1].payloads = [];
    });
    expect(result.failed.join()).toContain("not completed: on_search");
  });

  it("S1: the catalogue must be addressed to GCR", () => {
    const result = evaluateWith("S01", (run) => (request(run, "on_search").context.bap_id = "someone.else"));
    expect(result.failed.join()).toContain("context.bap_id is the GCR");
  });

  it("S2: the second catalogue must be for the test buyer app", () => {
    const result = evaluateWith(
      "S02",
      (run) => (request(run, "on_search_buyer_specific").context.bap_id = GCR_ID)
    );
    expect(result.failed.join()).toContain("context.bap_id is the test buyer app");
  });

  it("S3: needs a valid pull request for this run", () => {
    expect(evaluateWith("S03", () => undefined, (ctx) => (ctx.pull = null)).status).toBe("FAIL");
    const badSignature = evaluateWith("S03", () => undefined, (ctx) => (ctx.pull!.signatureValid = false));
    expect(badSignature.failed.join()).toContain("signature is valid");
  });

  it("S3: says the pull was simulated instead of claiming a valid signature", () => {
    const simulate = (ctx: GcrContext) => Object.assign(ctx.pull!, { simulated: true, signatureValid: false });
    const result = evaluateWith("S03", () => undefined, simulate);
    const names = result.checks.map((check) => check.name).join();
    expect(result.status).toBe("PASS");
    expect(names).toContain("simulated by the workbench");
    expect(names).not.toContain("signature is valid");
    // a simulated pull of an earlier run does not count
    const earlier = evaluateWith("S03", () => undefined, (ctx) => {
      simulate(ctx);
      ctx.pull!.transactionId = "earlier";
    });
    expect(earlier.status).toBe("FAIL");
  });

  it("S4: fails when the seller app NACKs the subscription", () => {
    const result = evaluateWith("S04", (run) => {
      run.steps[0].payloads[0].response = { response: { message: { ack: { status: "NACK" } } } };
    });
    expect(result.failed.join()).toContain("search_inc: ACKed by the seller app");
  });

  it("S6: the provider must be new compared with S1", () => {
    const result = evaluateWith("S06", (run) => {
      request(run, "on_search_inc_new_provider").message.catalog["bpp/providers"][0].id = "P1";
    });
    expect(result.failed.join()).toContain("was not in the S1 catalogue");
  });

  it("orders timestamps as instants, whatever their precision or offset", () => {
    // as text, "10:00:10.500Z" sorts before "10:00:10Z"
    const s7 = evaluateWith("S07", (run) => {
      request(run, "on_search_invalid").context.timestamp = "2026-12-09T10:00:10Z";
      request(run, "on_search").context.timestamp = "2026-12-09T10:00:10.500Z";
    });
    expect(s7.failed.join()).not.toContain("follows the rejected one");
    // 15:30+05:30 is 10:00Z, before 10:00:05Z
    const s2 = evaluateWith("S02", (run) => {
      request(run, "on_search").context.timestamp = "2026-12-09T15:30:00+05:30";
      request(run, "on_search_buyer_specific").context.timestamp = "2026-12-09T10:00:05Z";
    });
    expect(s2.failed.join()).not.toContain("comes after the generic one");
  });

  it("S7: the invalid on_search must have been NACKed", () => {
    const result = evaluateWith("S07", (run) => {
      run.steps[1].payloads[0].response = { response: { message: { ack: { status: "ACK" } } } };
    });
    expect(result.failed.join()).toContain("on_search_invalid: rejected by GCR with a NACK");
  });

  it("B4: the rejection must name the provider with the error", () => {
    const result = evaluateWith("B04", (run) => {
      request(run, "catalog_rejection").message.errors[0].path =
        "message.catalog.bpp/providers[?(@.id=='P1')]";
    });
    expect(result.failed.join()).toContain("names the provider with the error (P2)");
  });

  it("B4: reads the errors where the domain puts them, under message or at the top", () => {
    const atTop = evaluateWith("B04", (run) => {
      const rejection = request(run, "catalog_rejection");
      rejection.errors = rejection.message.errors;
      delete rejection.message;
    });
    expect(atTop.status).toBe("PASS");
    const none = evaluateWith("B04", (run) => delete request(run, "catalog_rejection").message);
    expect(none.failed.join()).toContain("errors lists the rejection");
  });

  it("B7 and B8a: the auto value must match the case", () => {
    const flip = (run: GcrRun) => (request(run, "search").message.intent.tags[0].list[0].value = "maybe");
    expect(evaluateWith("B07", flip).status).toBe("FAIL");
    expect(evaluateWith("B08A", flip).status).toBe("FAIL");
    expect(evaluateWith("B06", flip).failed.join()).toContain("auto is maybe");
  });

  it("B8b: the provider must be one GCR listed", () => {
    const result = evaluateWith("B08B", (run) => (request(run, "search").message.intent.provider.id = "P9"));
    expect(result.failed.join()).toContain("the provider is one GCR listed");
  });

  it("B10: the search must have no city and carry bap_features", () => {
    const result = evaluateWith("B10", (run) => {
      request(run, "search").context.city = "std:080";
      request(run, "search").message.intent.tags = [];
    });
    expect(result.failed).toHaveLength(2);
  });

  it("requires an Authorization header on the participant's calls", () => {
    const result = evaluateWith("B01", (run) => (run.steps[0].payloads[0].headers = {}));
    expect(result.failed.join()).toContain("signed with an Authorization header");
  });
});

describe("verdict and report", () => {
  const sellerCases = Object.keys(RUNS).filter((f) => roleOf(f) === "seller").map(caseOf);
  const input = {
    role: "seller" as const,
    gcrSubscriberId: GCR_ID,
    testBuyerId: TEST_BUYER,
    pull: context("seller").pull,
    cases: sellerCases,
  };

  it("is compliant only when every mandatory case passed", () => {
    expect(evaluateRuns(input, RUNS).verdict).toBe("COMPLIANT");
    const { [flowOf("S05")]: _skipped, ...rest } = RUNS;
    const partial = evaluateRuns(input, rest);
    expect(partial.verdict).toBe("NOT_COMPLIANT");
    expect(verdictOf(partial.cases.map((c) => (c.status === "NOT_RUN" ? { ...c, mandatory: false } : c)))).toBe(
      "COMPLIANT"
    );
    expect(verdictOf([])).toBe("NOT_COMPLIANT");
    // no mandatory case: nothing shows the app is compliant
    expect(verdictOf(partial.cases.map((c) => ({ ...c, mandatory: false })))).toBe("NOT_COMPLIANT");
  });

  it("reads the participant's ID from its calls", () => {
    expect(evaluateRuns(input, RUNS).npSubscriberId).toBe("gcr-stub-seller.localhost");
  });

  it("renders the section with the verdict, every case and escaped values", () => {
    const { [flowOf("S05")]: _skipped, ...rest } = RUNS;
    const cases = input.cases.map((c) => ({ ...c, title: "<script>" }));
    const passed = gcrReportSection("seller", evaluateRuns({ ...input, cases }, RUNS));
    expect(passed).toContain(">GCR compliant<");
    expect(passed).toContain("9 passed, 0 failed, 0 not run, of 9 cases for a seller app");
    expect(passed).toContain("&lt;script&gt;");
    expect(passed).not.toContain("<script");
    const partial = gcrReportSection("seller", evaluateRuns(input, rest));
    expect(partial).toContain("Not GCR compliant");
    expect(partial).toContain("This case was not run.");
  });
});
