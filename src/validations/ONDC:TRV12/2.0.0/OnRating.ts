import { Payload, TestResult } from "../../../types/payload";
import { saveFromElement } from "../../../utils/specLoader";
import {
  addFail,
  addPass,
  resolveTrv12Mode,
  validatePramaanContext,
} from "./pramaanChecks";

export default async function OnRating(
  element: Payload,
  sessionID: string,
  flowId: string,
  actionId: string,
  usecaseId?: string
): Promise<TestResult> {
  const result: TestResult = { response: {}, passed: [], failed: [] };
  if (element?.jsonResponse?.response) result.response = element.jsonResponse.response;

  const context = element?.jsonRequest?.context;
  const message = element?.jsonRequest?.message;
  const mode = resolveTrv12Mode(element, flowId, usecaseId);

  validatePramaanContext(context, "on_rating", mode, result);

  if (!message || typeof message !== "object") {
    addFail(result, "Verify 'message' object in on_rating");
  } else {
    addPass(result, "'message' object is present in on_rating");
  }

  await saveFromElement(element, sessionID, flowId, "jsonRequest");
  return result;
}
