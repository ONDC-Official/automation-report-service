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
  validateOrderQuote,
  validatePramaanContext,
  validateSettlementTermsTag,
} from "./pramaanChecks";
import { fetchTrv12State, saveTrv12State } from "./trv12State";

export default async function OnCancel(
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

    validatePramaanContext(context, "on_cancel", mode, result);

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

    const allowedStatuses =
      mode === "INTERCITY"
        ? ["ACTIVE", "COMPLETED", "CANCELLED", "SOFT_CANCEL"]
        : ["ACTIVE", "COMPLETED", "CANCELLED", "SOFT_CANCEL"];
    if (!allowedStatuses.includes(order.status)) {
      addFail(
        result,
        `'message.order.status' should be one of [${allowedStatuses.join(", ")}], got '${order.status}'`
      );
    } else {
      addPass(result, `'message.order.status' is '${order.status}'`);
    }

    if (order.cancellation) {
      if (!isNonEmptyString(order.cancellation.cancelled_by)) {
        addFail(result, "'message.order.cancellation.cancelled_by' should be a non-empty string");
      } else {
        addPass(
          result,
          `'message.order.cancellation.cancelled_by' is '${order.cancellation.cancelled_by}'`
        );
      }
      // 'time' is sent either as a timestamp string or as { timestamp }.
      const time = order.cancellation.time;
      const cancelledAt = typeof time === "string" ? time : time?.timestamp;
      // An airline soft cancel is only a quote of the charges, so nothing is cancelled yet.
      const isPendingCancel =
        mode === "AIRLINE" && order.status === "SOFT_CANCEL" && time === undefined;
      if (!isPendingCancel && (!isNonEmptyString(cancelledAt) || Number.isNaN(Date.parse(cancelledAt)))) {
        addFail(result, "'message.order.cancellation.time.timestamp' should be a valid timestamp");
      }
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
          validateFulfillmentStops(ful.stops, fPath, result, { requireLocationCode: true });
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
      const hasCancelChargesOrRefund =
        Array.isArray(order.quote.breakup) &&
        order.quote.breakup.some((b: any) =>
          ["CANCELLATION_CHARGES", "REFUND", "DIFF_AMOUNT"].includes(b?.title)
        );
      validateOrderQuote(
        order.quote,
        [
          "BASE_FARE",
          "TAX",
          "CONVENIENCE_FEE",
          "SEAT_FARE",
          "ADD_ONS",
          "CANCELLATION_CHARGES",
          "REFUND",
          "DIFF_AMOUNT",
        ],
        result,
        { checkSum: !hasCancelChargesOrRefund, checkTaxTags: true, mode }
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

    // Timestamp continuity
    const prevTimestamps = await fetchTrv12State(sessionID, context?.transaction_id, "order_timestamps");
    if (prevTimestamps) {
      if (prevTimestamps.created_at && order.created_at && order.created_at !== prevTimestamps.created_at) {
        addFail(
          result,
          `'message.order.created_at' (${order.created_at}) should equal initial created_at (${prevTimestamps.created_at})`
        );
      } else if (order.created_at) {
        addPass(result, "'message.order.created_at' matches previous order timestamp");
      }

      if (prevTimestamps.updated_at && order.updated_at) {
        if (new Date(order.updated_at).getTime() >= new Date(prevTimestamps.updated_at).getTime()) {
          addPass(result, "'message.order.updated_at' is monotonic with respect to previous updated_at");
        } else {
          addFail(
            result,
            `'message.order.updated_at' (${order.updated_at}) should not be earlier than previous (${prevTimestamps.updated_at})`
          );
        }
      }
    }

    if (isNonEmptyString(order.created_at) || isNonEmptyString(order.updated_at)) {
      await saveTrv12State(sessionID, context?.transaction_id, "order_timestamps", {
        created_at: order.created_at || prevTimestamps?.created_at,
        updated_at: order.updated_at || prevTimestamps?.updated_at,
      });
    }

    await saveFromElement(element, sessionID, flowId, "jsonRequest");
  } catch (err: any) {
    addFail(result, `Unexpected error during on_cancel validation: ${err?.message || String(err)}`);
  }

  return result;
}
