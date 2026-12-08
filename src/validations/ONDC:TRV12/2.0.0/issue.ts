import { Payload, TestResult } from "../../../types/payload";
import { saveFromElement } from "../../../utils/specLoader";
import {
  detectIgmVersion,
  validateIgm1Issue,
  validateIgm2Issue,
} from "../../shared/igmValidations";
import { resolveTrv12Mode, validatePramaanContext } from "./pramaanChecks";

export default async function issue(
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

  validatePramaanContext(context, "issue", mode, result);

  const igmVersion =
    flowId?.includes("2.0.0") || context?.version === "2.0.0" && detectIgmVersion(message) === "2.0.0"
      ? "2.0.0"
      : "1.0.0";

  if (igmVersion === "2.0.0") {
    validateIgm2Issue(message, result);
  } else {
    validateIgm1Issue(message, result);
  }

  await saveFromElement(element, sessionID, flowId, "jsonRequest");
  return result;
}
