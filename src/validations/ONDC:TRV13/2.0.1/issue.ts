import { TestResult, Payload } from "../../../types/payload";
import { saveFromElement } from "../../../utils/specLoader";
import {
  detectIgmVersion,
  validateIgm1Issue,
  validateIgm2Issue,
} from "../../shared/igmValidations";

// IGM 1.0.0 and 2.0.0 flows both run under ONDC:TRV13 2.0.1; pick the IGM version from the
// flow id when it names one, otherwise from the shape of the message.
function resolveIgmVersion(flowId: string, message: any): "1.0.0" | "2.0.0" {
  const id = String(flowId ?? "");
  if (/igm[_-]?1\.0\.0/i.test(id)) return "1.0.0";
  if (/igm[_-]?v?-?2\.0\.0/i.test(id)) return "2.0.0";
  return detectIgmVersion(message);
}

export default async function issue(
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
    if (igmVersion === "1.0.0") {
      validateIgm1Issue(message, result);
    } else {
      validateIgm2Issue(message, result, {
        sellerRaised: /seller[_-]?raised/i.test(String(flowId ?? "")),
      });
    }
    if (result.passed.length === 0 && result.failed.length === 0) {
      result.passed.push(`IGM ${igmVersion} issue validation executed`);
    }
  } catch (error) {
    result.failed.push(`IGM issue validation error: ${error}`);
  }

  await saveFromElement(element, sessionID, flowId, "jsonRequest");
  return result;
}
