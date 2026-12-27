import { Payload, TestResult } from "../../../types/payload";
import { saveFromElement } from "../../../utils/specLoader";
import {
  addFail,
  addPass,
  isNonEmptyString,
  resolveTrv12Mode,
  validateCancellationTerms,
  validateFulfillmentStops,
  validateOrderQuote,
  validatePramaanContext,
  validateSeatGridTag,
} from "./pramaanChecks";
import { saveTrv12State } from "./trv12State";

export default async function OnSelect(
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

    validatePramaanContext(context, "on_select", mode, result);

    const order = message?.order;
    if (!order || typeof order !== "object") {
      addFail(result, "Verify the presence of 'message.order' object");
      await saveFromElement(element, sessionID, flowId, "jsonRequest");
      return result;
    }
    addPass(result, "Verify the presence of 'message.order' object");

    // Provider
    if (!order.provider || !isNonEmptyString(order.provider.id)) {
      addFail(result, "'message.order.provider.id' should be a non-empty string");
    } else {
      addPass(result, `'message.order.provider.id' (${order.provider.id}) is valid`);
    }

    // Items
    if (!Array.isArray(order.items) || order.items.length === 0) {
      addFail(result, "'message.order.items' should be a non-empty array");
    } else {
      addPass(result, "'message.order.items' is a non-empty array");
      order.items.forEach((item: any, idx: number) => {
        const iPath = `message.order.items[${idx}]`;
        if (!isNonEmptyString(item?.id)) {
          addFail(result, `'${iPath}.id' should be a non-empty string`);
        }
        if (item?.price) {
          if (item.price.currency !== "INR") {
            addFail(result, `'${iPath}.price.currency' should be 'INR', got '${item.price.currency}'`);
          }
          if (!isNonEmptyString(item.price.value)) {
            addFail(result, `'${iPath}.price.value' should be a non-empty string`);
          }
        }
        if (mode === "AIRLINE" && Array.isArray(item.add_ons)) {
          item.add_ons.forEach((addon: any, aIdx: number) => {
            if (!isNonEmptyString(addon?.id)) {
              addFail(result, `'${iPath}.add_ons[${aIdx}].id' should be a non-empty string`);
            }
          });
        }
      });
    }

    // Fulfillments
    if (!Array.isArray(order.fulfillments) || order.fulfillments.length === 0) {
      addFail(result, "'message.order.fulfillments' should be a non-empty array");
    } else {
      addPass(result, "'message.order.fulfillments' is a non-empty array");
      order.fulfillments.forEach((ful: any, fIdx: number) => {
        const fPath = `message.order.fulfillments[${fIdx}]`;
        if (!isNonEmptyString(ful?.id)) {
          addFail(result, `'${fPath}.id' should be a non-empty string`);
        }

        if (ful.type !== "TICKET" && Array.isArray(ful.stops)) {
          validateFulfillmentStops(ful.stops, fPath, result, { requireLocationCode: true });
        }

        if (ful.type === "TICKET" && Array.isArray(ful.tags)) {
          const seatGridIdx = ful.tags.findIndex((t: any) => t?.descriptor?.code === "SEAT_GRID");
          if (seatGridIdx !== -1) {
            validateSeatGridTag(
              ful.tags[seatGridIdx],
              `${fPath}.tags[${seatGridIdx}]`,
              { requireSelected: false, mode },
              result
            );
          }
        }
      });
    }

    // Quote (Step II on_select has order.quote; Step I may omit or include)
    if (order.quote) {
      validateOrderQuote(
        order.quote,
        ["BASE_FARE", "TAX", "CONVENIENCE_FEE", "SEAT_FARE", "ADD_ONS"],
        result,
        { checkSum: true, checkTaxTags: true, mode }
      );
      if (isNonEmptyString(order.quote.price?.value)) {
        await saveTrv12State(sessionID, context?.transaction_id, "on_select_quote", {
          price: order.quote.price.value,
        });
      }
    }

    if (order.cancellation_terms) {
      validateCancellationTerms(order.cancellation_terms, result, false);
    }

    await saveFromElement(element, sessionID, flowId, "jsonRequest");
  } catch (err: any) {
    addFail(result, `Unexpected error during on_select validation: ${err?.message || String(err)}`);
  }

  return result;
}
