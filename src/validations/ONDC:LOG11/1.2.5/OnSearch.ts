import { Payload, TestResult } from "../../../types/payload";
import { checkOnSearchCommon } from "../../shared/logisticsCommonHandlers";

/**
 * LOG11 (P2H2P): the fulfillment "distance" tag (motorable_distance_type /
 * motorable_distance) is an on_search requirement for LOG10 (P2P) only. It is
 * not applicable to LOG11, so flag it if an LSP sends it.
 */
function checkNoDistanceTag(element: Payload, testResults: TestResult): void {
  const providers = element?.jsonRequest?.message?.catalog?.["bpp/providers"] || [];
  const found: string[] = [];
  for (const provider of providers) {
    for (const fulfillment of provider?.fulfillments || []) {
      if ((fulfillment?.tags || []).some((tag: any) => tag?.code === "distance")) {
        found.push(`provider '${provider?.id ?? "(unknown)"}' fulfillment '${fulfillment?.id ?? "(unknown)"}'`);
      }
    }
  }
  if (found.length > 0) {
    testResults.failed.push(
      `on_search: fulfillment tag 'distance' (motorable_distance_type/motorable_distance) is not applicable for LOG11 (P2H2P) and must not be sent; found in ${found.join(", ")}`
    );
  } else {
    testResults.passed.push("on_search: no 'distance' fulfillment tag (not applicable for LOG11 P2H2P)");
  }
}

export async function checkOnSearch(
  element: Payload, sessionID: string, flowId: string, action_id: string
): Promise<TestResult> {
  const testResults = await checkOnSearchCommon(element, sessionID, flowId, action_id);
  checkNoDistanceTag(element, testResults);
  return testResults;
}
