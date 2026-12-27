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

export default async function init(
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

    validatePramaanContext(context, "init", mode, result);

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
        if (!isNonEmptyString(item?.id)) {
          addFail(result, `'message.order.items[${idx}].id' should be a non-empty string`);
        }
        if (item?.quantity?.selected?.count !== undefined && typeof item.quantity.selected.count !== "number") {
          addFail(result, `'message.order.items[${idx}].quantity.selected.count' should be a number`);
        }
      });
    }

    // Fulfillments + customer
    if (!Array.isArray(order.fulfillments) || order.fulfillments.length === 0) {
      addFail(result, "'message.order.fulfillments' should be a non-empty array");
    } else {
      addPass(result, "'message.order.fulfillments' is a non-empty array");
      let hasCustomer = false;
      order.fulfillments.forEach((ful: any, fIdx: number) => {
        const fPath = `message.order.fulfillments[${fIdx}]`;
        if (!isNonEmptyString(ful?.id)) {
          addFail(result, `'${fPath}.id' should be a non-empty string`);
        }
        if (ful?.customer) {
          hasCustomer = true;
          validateFulfillmentCustomer(ful.customer, fPath, mode, result);
        } else if (ful?.type === "TICKET") {
          addFail(result, `'${fPath}.customer' should be present on TICKET fulfillment`);
        }
      });
      if (!hasCustomer && mode === "AIRLINE") {
        addFail(result, "At least one fulfillment in 'message.order.fulfillments' should have 'customer'");
      }
    }

    // Billing
    validateBilling(order.billing, mode, result);

    // Payments + settlement calculation
    const savedQuote = await fetchTrv12State(sessionID, context?.transaction_id, "on_select_quote");
    const savedBff = await fetchTrv12State(sessionID, context?.transaction_id, "bff_tag");
    const quotePrice = savedQuote?.price ? parseFloat(savedQuote.price) : undefined;

    if (!Array.isArray(order.payments) || order.payments.length === 0) {
      addFail(result, "'message.order.payments' should be a non-empty array");
    } else {
      addPass(result, "'message.order.payments' is a non-empty array");
      order.payments.forEach((pay: any, pIdx: number) => {
        const pPath = `message.order.payments[${pIdx}]`;
        if (!pay.collected_by || !["BAP", "BPP"].includes(pay.collected_by)) {
          addFail(result, `'${pPath}.collected_by' should be 'BAP' or 'BPP'`);
        } else {
          addPass(result, `'${pPath}.collected_by' is '${pay.collected_by}'`);
        }
        if (!pay.status || !["PAID", "NOT-PAID"].includes(pay.status)) {
          addFail(result, `'${pPath}.status' should be 'PAID' or 'NOT-PAID'`);
        }
        if (!pay.type || !["PRE-ORDER", "ON-FULFILLMENT", "POST-FULFILLMENT"].includes(pay.type)) {
          addFail(result, `'${pPath}.type' should be 'PRE-ORDER', 'ON-FULFILLMENT', or 'POST-FULFILLMENT'`);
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
    addFail(result, `Unexpected error during init validation: ${err?.message || String(err)}`);
  }

  return result;
}
