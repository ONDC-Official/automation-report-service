import { Payload, TestResult } from "../../../types/payload";
import { saveFromElement } from "../../../utils/specLoader";
import {
  airlineSettlementCodes,
  addFail,
  addPass,
  calculateSettlementAmountMobility,
  isNonEmptyString,
  resolveTrv12Mode,
  validateBilling,
  validateBuyerFinderFeesTag,
  validateFulfillmentCustomer,
  validatePramaanContext,
  validateSettlementTermsTag,
} from "./pramaanChecks";
import { fetchTrv12State } from "./trv12State";

export default async function confirm(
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

    validatePramaanContext(context, "confirm", mode, result);

    const order = message?.order;
    if (!order || typeof order !== "object") {
      addFail(result, "Verify the presence of 'message.order' object");
      await saveFromElement(element, sessionID, flowId, "jsonRequest");
      return result;
    }
    addPass(result, "Verify the presence of 'message.order' object");

    if (!order.provider || !isNonEmptyString(order.provider.id)) {
      addFail(result, "'message.order.provider.id' should be a non-empty string");
    } else {
      addPass(result, `'message.order.provider.id' (${order.provider.id}) is valid`);
    }

    if (!Array.isArray(order.items) || order.items.length === 0) {
      addFail(result, "'message.order.items' should be a non-empty array");
    } else {
      addPass(result, "'message.order.items' is a non-empty array");
      order.items.forEach((item: any, idx: number) => {
        if (!isNonEmptyString(item?.id)) {
          addFail(result, `'message.order.items[${idx}].id' should be a non-empty string`);
        }
      });
    }

    if (!Array.isArray(order.fulfillments) || order.fulfillments.length === 0) {
      addFail(result, "'message.order.fulfillments' should be a non-empty array");
    } else {
      addPass(result, "'message.order.fulfillments' is a non-empty array");
      order.fulfillments.forEach((ful: any, fIdx: number) => {
        const fPath = `message.order.fulfillments[${fIdx}]`;
        if (!isNonEmptyString(ful?.id)) {
          addFail(result, `'${fPath}.id' should be a non-empty string`);
        }
        if (ful?.customer) {
          validateFulfillmentCustomer(ful.customer, fPath, mode, result);
        }
      });
    }

    validateBilling(order.billing, mode, result);

    const savedQuote = await fetchTrv12State(sessionID, context?.transaction_id, "on_select_quote");
    const savedBff = await fetchTrv12State(sessionID, context?.transaction_id, "bff_tag");
    const quotePrice = savedQuote?.price ? parseFloat(savedQuote.price) : undefined;

    if (!Array.isArray(order.payments) || order.payments.length === 0) {
      addFail(result, "'message.order.payments' should be a non-empty array");
    } else {
      addPass(result, "'message.order.payments' is a non-empty array");
      order.payments.forEach((pay: any, pIdx: number) => {
        const pPath = `message.order.payments[${pIdx}]`;
        if (!isNonEmptyString(pay.id) && mode !== "INTERCITY") {
          addFail(result, `'${pPath}.id' should be a non-empty string`);
        }
        if (!pay.collected_by || !["BAP", "BPP"].includes(pay.collected_by)) {
          addFail(result, `'${pPath}.collected_by' should be 'BAP' or 'BPP'`);
        }
        if (pay.status !== "PAID") {
          addFail(result, `'${pPath}.status' should be 'PAID', got '${pay.status}'`);
        } else {
          addPass(result, `'${pPath}.status' is 'PAID'`);
        }
        if (!pay.type || !["PRE-ORDER", "ON-FULFILLMENT", "POST-FULFILLMENT"].includes(pay.type)) {
          addFail(result, `'${pPath}.type' should be 'PRE-ORDER', 'ON-FULFILLMENT', or 'POST-FULFILLMENT'`);
        }

        if (!pay.params || typeof pay.params !== "object") {
          addFail(result, `'${pPath}.params' should be an object`);
        } else {
          if (!isNonEmptyString(pay.params.transaction_id)) {
            addFail(result, `'${pPath}.params.transaction_id' should be a non-empty string`);
          }
          if (pay.params.currency !== "INR") {
            addFail(result, `'${pPath}.params.currency' should be 'INR'`);
          }
          if (!isNonEmptyString(pay.params.amount)) {
            addFail(result, `'${pPath}.params.amount' should be a non-empty string`);
          }
        }

        const bffTag = validateBuyerFinderFeesTag(pay.tags, pPath, result, true, mode);
        const effectiveBff = bffTag || savedBff?.tag;
        const expectedSettlement =
          quotePrice !== undefined && effectiveBff
            ? calculateSettlementAmountMobility(pay.collected_by, quotePrice, effectiveBff)
            : undefined;

        validateSettlementTermsTag(
          pay.tags,
          pPath,
          result,
          mode === "AIRLINE"
            ? airlineSettlementCodes(pay.tags, ["STATIC_TERMS", "SETTLEMENT_AMOUNT"])
            : [
              "SETTLEMENT_WINDOW",
              "SETTLEMENT_BASIS",
              "SETTLEMENT_TYPE",
              "MANDATORY_ARBITRATION",
              "COURT_JURISDICTION",
              "DELAY_INTEREST",
              "STATIC_TERMS",
              "SETTLEMENT_AMOUNT",
              ],
          expectedSettlement
        );
      });
    }

    await saveFromElement(element, sessionID, flowId, "jsonRequest");
  } catch (err: any) {
    addFail(result, `Unexpected error during confirm validation: ${err?.message || String(err)}`);
  }

  return result;
}
