/**
 * reportService routes by domain (the Beckn validators and template, or Pramaan) and adds the
 * GCR section of a session that ran GCR cases.
 */
jest.mock("../dbService");
jest.mock("../cacheService", () => ({ CacheService: { set: jest.fn().mockResolvedValue(undefined), get: jest.fn() } }));
jest.mock("../validationModule", () => ({ validationModule: jest.fn().mockResolvedValue({ finalReport: {}, flowErrors: {} }) }));
jest.mock("../../templates/generateReport", () => ({ generateCustomHTMLReport: jest.fn(() => ({ html: "<beckn/>", flowResults: { F1: "PASS" } })) }));
jest.mock("../../utils/payloadUtils", () => ({
  generateTestsFromPayloads: jest.fn().mockResolvedValue({ tests: [], subscriber_id: "np" }),
  resolveUsecaseKey: jest.fn(() => undefined), // main reads it on the Pramaan path
}));
jest.mock("axios");

import axios from "axios";
import { fetchPayloads, fetchSessionDetails } from "../dbService";
import { validationModule } from "../validationModule";
import { generateCustomHTMLReport } from "../../templates/generateReport";
import { ReportService } from "../reportService";

const mocked = <T extends (...args: any[]) => any>(fn: T) => fn as unknown as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
  mocked(axios.get).mockResolvedValue({ data: { sequence: [] } });
  mocked(axios.post).mockResolvedValue({ data: { message: { ack: { status: "ACK" } } } });
  mocked(fetchPayloads).mockResolvedValue({ F1: [] });
});

describe("ReportService.generate routing", () => {
  it("keeps a Beckn session on the Beckn validators and template", async () => {
    mocked(fetchSessionDetails).mockResolvedValue({ domain: "ONDC:TRV11", version: "2.1.0", usecaseId: "metro", npType: "BAP", flowMap: { F1: "t1" } });
    const out = await new ReportService().generate("s1", { F1: [] });
    expect(out).toEqual({ html: "<beckn/>", flowResults: { F1: "PASS" } });
    expect(validationModule).toHaveBeenCalledTimes(1);
    expect(generateCustomHTMLReport).toHaveBeenCalledTimes(1);
  });

  it("keeps a Beckn domain that is not enabled on Pramaan", async () => {
    process.env.PRAMAAN_URL = "http://pramaan.local/run";
    // A made-up domain, so the test never depends on which real domains are enabled today.
    mocked(fetchSessionDetails).mockResolvedValue({ domain: "ONDC:TEST99", version: "9.9.9", usecaseId: "x", npType: "BAP", flowMap: { F1: "t1" } });
    await new ReportService().generate("s1", { F1: [] });
    expect(mocked(axios.post).mock.calls.some(([url]) => url === "http://pramaan.local/run")).toBe(true);
    expect(validationModule).not.toHaveBeenCalled();
  });
});

describe("GCR cases", () => {
  const G1 = "GCR_S01_GENERIC_FULL_CATALOG";
  const G2 = "GCR_S02_BUYER_SPECIFIC_FULL_CATALOG";
  const gcr = {
    role: "seller" as const,
    gcrSubscriberId: "wb",
    testBuyerId: "tb",
    cases: [G1, G2].map((flowId) => ({ flowId, caseId: flowId.slice(4, 7), title: flowId, mandatory: true })),
  };
  const session = (flowMap: Record<string, string>) =>
    mocked(fetchSessionDetails).mockResolvedValue({ domain: "ONDC:RET10", version: "1.2.5", usecaseId: "GROCERY", npType: "BPP", flowMap });
  const templateArgs = () => mocked(generateCustomHTMLReport).mock.calls[0]!;

  it("adds them as the last section and keeps them from the domain's validators", async () => {
    session({ F1: "t1", [G1]: "t2" });
    await new ReportService().generate("s1", { F1: [], [G1]: [] }, undefined, undefined, gcr);
    expect(Object.keys(mocked(validationModule).mock.calls[0]![0])).toEqual(["F1"]);
    expect(templateArgs()[3]).toContain("GCR Compliance");
    expect(templateArgs()[3]).toContain("Not run");
  });

  it("still says what is left to test when only they were run", async () => {
    mocked(validationModule).mockResolvedValueOnce({ finalReport: { mandatoryFlows: "F1 is/are mandatory" }, flowErrors: {} });
    session({ [G1]: "t2" });
    await new ReportService().generate("s1", { [G1]: [] }, undefined, undefined, gcr);
    expect(validationModule).toHaveBeenCalledWith({}, "s1");
    expect(templateArgs()[0].finalReport).toEqual({
      noFlows: expect.stringContaining("None of the domain's own flows were run"),
      mandatoryFlows: "F1 is/are mandatory",
    });
    expect(templateArgs()[3]).toContain("GCR Compliance");
  });

  it("says nothing about GCR when no case was run", async () => {
    session({ F1: "t1" });
    await new ReportService().generate("s1", { F1: [] }, undefined, undefined, gcr);
    expect(templateArgs()[3]).toBe("");
  });

  it("does not fail a case whose payloads could not be read", async () => {
    session({ [G1]: "t2" });
    mocked(axios.get).mockResolvedValue({
      data: { sequence: [{ actionId: "on_search", payloads: { payloads: [{ payloadId: "p1" }, { payloadId: "p2" }] } }] },
    });
    mocked(fetchPayloads).mockResolvedValue({ [G1]: [{ payloadId: "p1" }] });
    await new ReportService().generate("s1", { [G1]: [] }, undefined, undefined, gcr);
    expect(templateArgs()[3]).toContain("could not be evaluated");
    expect(templateArgs()[3]).toContain("The recorded calls of S01 could not be read");
    expect(templateArgs()[3]).not.toContain("Not GCR compliant");
  });

  it("still gives the normal report when they cannot be evaluated", async () => {
    session({ F1: "t1", [G1]: "t2" });
    mocked(axios.get).mockImplementation((_url: string, { params }: any) =>
      params.transaction_id === "t2" ? Promise.reject(new Error("down")) : Promise.resolve({ data: { sequence: [] } })
    );
    await new ReportService().generate("s1", { F1: [], [G1]: [] }, undefined, undefined, gcr);
    expect(validationModule).toHaveBeenCalledTimes(1);
    expect(templateArgs()[3]).toContain("could not be evaluated");
  });
});

describe("saving the report", () => {
  const session = { domain: "ONDC:TRV11", version: "2.1.0", usecaseId: "metro", npType: "BAP", flowMap: { F1: "t1" } };
  const saveCalls = (answer: () => Promise<unknown>) =>
    mocked(axios.post).mockImplementation((url: string) =>
      url.includes("/report/PW_") ? answer() : Promise.resolve({ data: {} })
    );

  it("answers only once the report is stored, so it can be opened straight away", async () => {
    mocked(fetchSessionDetails).mockResolvedValue(session);
    let stored: (value: unknown) => void = () => undefined;
    saveCalls(() => new Promise((resolve) => (stored = resolve)));
    let answered = false;
    const generating = new ReportService().generate("s1", { F1: [] }).then(() => (answered = true));
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(answered).toBe(false);
    stored({ data: {} });
    await generating;
    expect(answered).toBe(true);
  });

  it("still returns the report when it could not be stored", async () => {
    mocked(fetchSessionDetails).mockResolvedValue(session);
    saveCalls(() => Promise.reject(new Error("db down")));
    await expect(new ReportService().generate("s1", { F1: [] })).resolves.toMatchObject({ html: "<beckn/>" });
  });
});
