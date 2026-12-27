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
  validateSettlementTermsTag,
} from "./pramaanChecks";

export default async function OnStatus(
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

    validatePramaanContext(context, "on_status", mode, result);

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

    if (!["ACTIVE", "COMPLETED", "CANCELLED", "SOFT_CANCEL"].includes(order.status)) {
      addFail(result, `'message.order.status' (${order.status}) is invalid`);
    } else {
      addPass(result, `'message.order.status' is '${order.status}'`);
    }

    if (!order.provider || !isNonEmptyString(order.provider.id)) {
      addFail(result, "'message.order.provider.id' should be a non-empty string");
    }

    if (!Array.isArray(order.items) || order.items.length === 0) {
      addFail(result, "'message.order.items' should be a non-empty array");
    }

    if (Array.isArray(order.fulfillments)) {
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
        if (ful.customer) {
          validateFulfillmentCustomer(ful.customer, fPath, mode, result);
        }
      });
    }

    if (order.billing) {
      validateBilling(order.billing, mode, result);
    }

    if (order.quote) {
      validateOrderQuote(
        order.quote,
        ["BASE_FARE", "TAX", "CONVENIENCE_FEE", "SEAT_FARE", "ADD_ONS"],
        result,
        { checkSum: true, checkTaxTags: true, mode }
      );
    }

    if (Array.isArray(order.payments)) {
      order.payments.forEach((pay: any, pIdx: number) => {
        const pPath = `message.order.payments[${pIdx}]`;
        if (pay.tags) {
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
        }
      });
    }

    if (order.cancellation_terms) {
      validateCancellationTerms(order.cancellation_terms, result, false);
    }

    if (mode === "AIRLINE" && order.documents !== undefined) {
      validateOrderDocuments(order.documents, result);
    }

    await saveFromElement(element, sessionID, flowId, "jsonRequest");
  } catch (err: any) {
    addFail(result, `Unexpected error during on_status validation: ${err?.message || String(err)}`);
  }

  return result;
}
