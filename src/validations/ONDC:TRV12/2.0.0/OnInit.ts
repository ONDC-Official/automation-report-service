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
  validateCancellationTerms,
  validateFulfillmentCustomer,
  validateFulfillmentStops,
  validateOrderQuote,
  validatePramaanContext,
  validateSettlementTermsTag,
} from "./pramaanChecks";
import { fetchTrv12State, saveTrv12State } from "./trv12State";

export default async function OnInit(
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

    validatePramaanContext(context, "on_init", mode, result);

    const order = message?.order;
    const error = (element?.jsonRequest as any)?.error;
    // The error-response flow answers init with an error object instead of an order.
    if (!order && flowId?.toLowerCase().includes("error_response") && error?.code && error?.message) {
      addPass(result, `'on_init' returned error '${error.code}' as expected for this flow`);
      await saveFromElement(element, sessionID, flowId, "jsonRequest");
      return result;
    }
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
        if (!isNonEmptyString(item?.id)) {
          addFail(result, `'message.order.items[${idx}].id' should be a non-empty string`);
        }
        if (item?.price && !isNonEmptyString(item.price.value)) {
          addFail(result, `'message.order.items[${idx}].price.value' should be a non-empty string`);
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
        if (ful.type === "TRIP" && Array.isArray(ful.stops)) {
          validateFulfillmentStops(ful.stops, fPath, result, { requireLocationCode: true });
        }
        if (ful.type === "TICKET" && ful.customer) {
          validateFulfillmentCustomer(ful.customer, fPath, mode, result);
        }
      });
    }

    // Billing
    if (order.billing || mode !== "INTERCITY") {
      validateBilling(order.billing, mode, result);
    }

    // Quote
    validateOrderQuote(
      order.quote,
      ["BASE_FARE", "TAX", "CONVENIENCE_FEE", "SEAT_FARE", "ADD_ONS"],
      result,
      { checkSum: true, checkTaxTags: true, mode }
    );
    if (isNonEmptyString(order.quote?.price?.value)) {
      await saveTrv12State(sessionID, context?.transaction_id, "on_select_quote", {
        price: order.quote.price.value,
      });
    }

    // Payments
    const savedBff = await fetchTrv12State(sessionID, context?.transaction_id, "bff_tag");
    const quotePrice = isNonEmptyString(order.quote?.price?.value)
      ? parseFloat(order.quote.price.value)
      : undefined;

    if (!Array.isArray(order.payments) || order.payments.length === 0) {
      addFail(result, "'message.order.payments' should be a non-empty array");
    } else {
      addPass(result, "'message.order.payments' is a non-empty array");
      order.payments.forEach((pay: any, pIdx: number) => {
        const pPath = `message.order.payments[${pIdx}]`;
        if (!pay.collected_by || !["BAP", "BPP"].includes(pay.collected_by)) {
          addFail(result, `'${pPath}.collected_by' should be 'BAP' or 'BPP'`);
        }
        if (!pay.status || !["PAID", "NOT-PAID"].includes(pay.status)) {
          addFail(result, `'${pPath}.status' should be 'PAID' or 'NOT-PAID'`);
        }
        if (!pay.type || !["PRE-ORDER", "ON-FULFILLMENT", "POST-FULFILLMENT"].includes(pay.type)) {
          addFail(result, `'${pPath}.type' should be 'PRE-ORDER', 'ON-FULFILLMENT', or 'POST-FULFILLMENT'`);
        }

        if (!pay.params || typeof pay.params !== "object") {
          addFail(result, `'${pPath}.params' should be an object`);
        } else {
          if (!isNonEmptyString(pay.params.bank_code)) {
            addFail(result, `'${pPath}.params.bank_code' should be a non-empty string`);
          }
          if (!isNonEmptyString(pay.params.bank_account_number)) {
            addFail(result, `'${pPath}.params.bank_account_number' should be a non-empty string`);
          }
          if (!isNonEmptyString(pay.params.virtual_payment_address)) {
            addFail(result, `'${pPath}.params.virtual_payment_address' should be a non-empty string`);
          }
          if (mode === "AIRLINE" && pay.params.currency && pay.params.currency !== "INR") {
            addFail(result, `'${pPath}.params.currency' should be 'INR'`);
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

    // Cancellation terms
    validateCancellationTerms(order.cancellation_terms, result, true);

    await saveFromElement(element, sessionID, flowId, "jsonRequest");
  } catch (err: any) {
    addFail(result, `Unexpected error during on_init validation: ${err?.message || String(err)}`);
  }

  return result;
}
