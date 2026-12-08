import { Payload, TestResult } from "../../../types/payload";
import { saveFromElement } from "../../../utils/specLoader";
import {
  addFail,
  addPass,
  isNonEmptyString,
  resolveTrv12Mode,
  validatePramaanContext,
} from "./pramaanChecks";

export default async function update(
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

    validatePramaanContext(context, "update", mode, result);

    if (!message || typeof message !== "object") {
      addFail(result, "Verify the presence of 'message' object");
      await saveFromElement(element, sessionID, flowId, "jsonRequest");
      return result;
    }

    if (!isNonEmptyString(message.update_target)) {
      addFail(result, "'message.update_target' should be a non-empty string");
    } else {
      addPass(result, `'message.update_target' (${message.update_target}) is valid`);
    }

    if (!message.order || typeof message.order !== "object") {
      addFail(result, "'message.order' should be an object");
    } else {
      if (!isNonEmptyString(message.order.id)) {
        addFail(result, "'message.order.id' should be a non-empty string");
      } else {
        addPass(result, `'message.order.id' (${message.order.id}) is valid`);
      }
      if (Array.isArray(message.order.fulfillments)) {
        message.order.fulfillments.forEach((ful: any, idx: number) => {
          if (!isNonEmptyString(ful?.id)) {
            addFail(result, `'message.order.fulfillments[${idx}].id' should be a non-empty string`);
          }
        });
      }
    }

    await saveFromElement(element, sessionID, flowId, "jsonRequest");
  } catch (err: any) {
    addFail(result, `Unexpected error during update validation: ${err?.message || String(err)}`);
  }

  return result;
}
