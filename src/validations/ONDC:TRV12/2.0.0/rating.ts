import { Payload, TestResult } from "../../../types/payload";
import { saveFromElement } from "../../../utils/specLoader";
import {
  addFail,
  addPass,
  isNonEmptyString,
  resolveTrv12Mode,
  validatePramaanContext,
} from "./pramaanChecks";

export default async function rating(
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

  validatePramaanContext(context, "rating", mode, result);

  if (!Array.isArray(message?.ratings) || message.ratings.length === 0) {
    addFail(result, "'message.ratings' should be a non-empty array");
  } else {
    addPass(result, "'message.ratings' is a non-empty array");
    message.ratings.forEach((r: any, idx: number) => {
      if (!isNonEmptyString(r?.id)) {
        addFail(result, `'message.ratings[${idx}].id' should be a non-empty string`);
      }
      if (!isNonEmptyString(r?.rating_category)) {
        addFail(result, `'message.ratings[${idx}].rating_category' should be a non-empty string`);
      }
      if (r?.value === undefined || r?.value === null) {
        addFail(result, `'message.ratings[${idx}].value' should be present`);
      } else {
        addPass(result, `'message.ratings[${idx}].value' (${r.value}) is valid`);
      }
    });
  }

  await saveFromElement(element, sessionID, flowId, "jsonRequest");
  return result;
}
