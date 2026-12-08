import { Payload, TestResult } from "../../../types/payload";
import { saveFromElement } from "../../../utils/specLoader";
import {
  addFail,
  addPass,
  isNonEmptyString,
  resolveTrv12Mode,
  validatePramaanContext,
} from "./pramaanChecks";

export default async function cancel(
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

    validatePramaanContext(context, "cancel", mode, result);

    if (!message || typeof message !== "object") {
      addFail(result, "Verify the presence of 'message' object");
      await saveFromElement(element, sessionID, flowId, "jsonRequest");
      return result;
    }

    if (!isNonEmptyString(message.order_id)) {
      addFail(result, "'message.order_id' should be a non-empty string");
    } else {
      addPass(result, `'message.order_id' (${message.order_id}) is valid`);
    }

    if (!isNonEmptyString(message.cancellation_reason_id)) {
      addFail(result, "'message.cancellation_reason_id' should be a non-empty string");
    } else {
      addPass(
        result,
        `'message.cancellation_reason_id' (${message.cancellation_reason_id}) is valid`
      );
    }

    if (message.descriptor) {
      if (!isNonEmptyString(message.descriptor.name)) {
        addFail(result, "'message.descriptor.name' should be a non-empty string");
      } else {
        addPass(result, `'message.descriptor.name' (${message.descriptor.name}) is valid`);
      }

      if (!isNonEmptyString(message.descriptor.code)) {
        addFail(result, "'message.descriptor.code' should be a non-empty string");
      } else if (
        mode === "AIRLINE" &&
        !["SOFT_CANCEL", "CONFIRM_CANCEL"].includes(message.descriptor.code)
      ) {
        addFail(
          result,
          `'message.descriptor.code' should be 'SOFT_CANCEL' or 'CONFIRM_CANCEL', got '${message.descriptor.code}'`
        );
      } else {
        addPass(result, `'message.descriptor.code' (${message.descriptor.code}) is valid`);
      }
    }

    await saveFromElement(element, sessionID, flowId, "jsonRequest");
  } catch (err: any) {
    addFail(result, `Unexpected error during cancel validation: ${err?.message || String(err)}`);
  }

  return result;
}
