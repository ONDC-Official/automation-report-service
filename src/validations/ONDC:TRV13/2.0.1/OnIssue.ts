import { TestResult, Payload } from "../../../types/payload";
import { saveFromElement } from "../../../utils/specLoader";
import {
  detectIgmVersion,
  validateIgm1OnIssue,
  validateIgm2OnIssue,
} from "../../shared/igmValidations";

// IGM 1.0.0 and 2.0.0 flows both run under ONDC:TRV13 2.0.1; pick the IGM version from the
// flow id when it names one, otherwise from the shape of the message.
function resolveIgmVersion(flowId: string, message: any): "1.0.0" | "2.0.0" {
  const id = String(flowId ?? "");
  if (/igm[_-]?1\.0\.0/i.test(id)) return "1.0.0";
  if (/igm[_-]?v?-?2\.0\.0/i.test(id)) return "2.0.0";
  return detectIgmVersion(message);
}

export default async function on_issue(
  element: Payload,
  sessionID: string,
  flowId: string,
  actionId: string
): Promise<TestResult> {
  const message = element?.jsonRequest?.message;
  const result: TestResult = {
    response: element?.jsonResponse?.response || {},
    passed: [],
    failed: [],
  };

  try {
    const igmVersion = resolveIgmVersion(flowId, message);
    const error = element?.jsonRequest?.error;
    const isErrorCodeFlow = /error[_-]?codes/i.test(String(flowId ?? ""));
    if (isErrorCodeFlow && error && !message) {
      // The Error Codes flow answers with an error and no message
      if (error.code && error.message) {
        result.passed.push(`on_issue: error response ${error.code} present`);
      } else {
        result.failed.push("on_issue: error.code and error.message are required");
      }
    } else if (igmVersion === "1.0.0") {
      validateIgm1OnIssue(message, result);
    } else {
      validateIgm2OnIssue(message, result, {
        sellerRaised: /seller[_-]?raised/i.test(String(flowId ?? "")),
      });
    }
    if (result.passed.length === 0 && result.failed.length === 0) {
      result.passed.push(`IGM ${igmVersion} on_issue validation executed`);
    }
  } catch (error) {
    result.failed.push(`IGM on_issue validation error: ${error}`);
  }

  await saveFromElement(element, sessionID, flowId, "jsonRequest");
  return result;
}
