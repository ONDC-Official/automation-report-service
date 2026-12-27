import { Payload, TestResult } from "../../../types/payload";
import { saveFromElement } from "../../../utils/specLoader";
import {
  airlineSettlementCodes,
  addFail,
  addPass,
  isNonEmptyString,
  resolveTrv12Mode,
  validateBilling,
  validateBuyerFinderFeesTag,
  validateCancellationTerms,
  validateFulfillmentCustomer,
  validateFulfillmentStops,
  validateOrderDocuments,
  validateOrderQuote,
  validatePramaanContext,
  validateSeatGridTag,
  validateSettlementTermsTag,
} from "./pramaanChecks";
import { saveTrv12State } from "./trv12State";

export default async function OnConfirm(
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

    validatePramaanContext(context, "on_confirm", mode, result);

    const order = message?.order;
    if (!order || typeof order !== "object") {
      addFail(result, "Verify the presence of 'message.order' object");
      await saveFromElement(element, sessionID, flowId, "jsonRequest");
      return result;
    }
    addPass(result, "Verify the presence of 'message.order' object");

    if (!isNonEmptyString(order.id)) {
      addFail(result, "'message.order.id' should be a non-empty string");
    } else {
      addPass(result, `'message.order.id' (${order.id}) is valid`);
    }

    if (!["ACTIVE", "COMPLETED"].includes(order.status)) {
      addFail(result, `'message.order.status' should be 'ACTIVE' or 'COMPLETED', got '${order.status}'`);
    } else {
      addPass(result, `'message.order.status' is '${order.status}'`);
    }

    // Provider
    if (!order.provider || !isNonEmptyString(order.provider.id)) {
      addFail(result, "'message.order.provider.id' should be a non-empty string");
    }

    // Items
    if (!Array.isArray(order.items) || order.items.length === 0) {
      addFail(result, "'message.order.items' should be a non-empty array");
    } else {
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
          validateFulfillmentStops(ful.stops, fPath, result, {
            requireLocationCode: true,
            requireAuthorization: true,
            mode,
          });
        }
        if (ful.type === "TICKET") {
          if (ful.customer) validateFulfillmentCustomer(ful.customer, fPath, mode, result);
          if (Array.isArray(ful.tags)) {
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

    // Payments
    if (!Array.isArray(order.payments) || order.payments.length === 0) {
      addFail(result, "'message.order.payments' should be a non-empty array");
    } else {
      addPass(result, "'message.order.payments' is a non-empty array");
      order.payments.forEach((pay: any, pIdx: number) => {
        const pPath = `message.order.payments[${pIdx}]`;
        if (!isNonEmptyString(pay.id)) {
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
          if (!isNonEmptyString(pay.params.bank_code)) {
            addFail(result, `'${pPath}.params.bank_code' should be a non-empty string`);
          }
          if (!isNonEmptyString(pay.params.bank_account_number)) {
            addFail(result, `'${pPath}.params.bank_account_number' should be a non-empty string`);
          }
          if (!isNonEmptyString(pay.params.virtual_payment_address)) {
            addFail(result, `'${pPath}.params.virtual_payment_address' should be a non-empty string`);
          }
        }
        validateBuyerFinderFeesTag(pay.tags, pPath, result, true, mode);
        validateSettlementTermsTag(pay.tags, pPath, result, mode === "AIRLINE"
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
            ]);
      });
    }

    // Cancellation terms
    validateCancellationTerms(order.cancellation_terms, result, true);

    // Documents for Airline
    if (mode === "AIRLINE" && order.documents !== undefined) {
      validateOrderDocuments(order.documents, result);
    }

    // Created / updated timestamps
    if (!isNonEmptyString(order.created_at)) {
      addFail(result, "'message.order.created_at' should be a non-empty ISO timestamp");
    }
    if (!isNonEmptyString(order.updated_at)) {
      addFail(result, "'message.order.updated_at' should be a non-empty ISO timestamp");
    }

    if (isNonEmptyString(order.created_at) || isNonEmptyString(order.updated_at)) {
      await saveTrv12State(sessionID, context?.transaction_id, "order_timestamps", {
        created_at: order.created_at,
        updated_at: order.updated_at,
      });
    }

    await saveFromElement(element, sessionID, flowId, "jsonRequest");
  } catch (err: any) {
    addFail(result, `Unexpected error during on_confirm validation: ${err?.message || String(err)}`);
  }

  return result;
}
