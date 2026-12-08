import { Payload, TestResult } from "../../../types/payload";
import { saveFromElement } from "../../../utils/specLoader";
import {
  addFail,
  addPass,
  isNonEmptyString,
  resolveTrv12Mode,
  validatePramaanContext,
} from "./pramaanChecks";

export default async function status(
  element: Payload,
  sessionID: string,
  flowId: string,
  actionId: string,
  usecaseId?: string
): Promise<TestResult> {
  const result: TestResult = {
    response: {},
    passed: [],
    failed: [],
  };

  if (element?.jsonResponse?.response) {
    result.response = element.jsonResponse.response;
  }

  try {
    const context = element?.jsonRequest?.context;
    const message = element?.jsonRequest?.message;
    const mode = resolveTrv12Mode(element, flowId, usecaseId);

    validatePramaanContext(context, "status", mode, result);

    if (!message || (!isNonEmptyString(message.order_id) && !isNonEmptyString(message.ref_id))) {
      addFail(result, "'message.order_id' or 'message.ref_id' should be a non-empty string");
    } else {
      addPass(
        result,
        `Status reference ID (${message.order_id || message.ref_id}) is valid`
      );
    }

    await saveFromElement(element, sessionID, flowId, "jsonRequest");
  } catch (err: any) {
    addFail(result, `Unexpected error during status validation: ${err?.message || String(err)}`);
  }

  return result;
}
