import { Payload, TestResult } from "../../../types/payload";
import { saveFromElement } from "../../../utils/specLoader";
import {
  addFail,
  airlineSettlementCodes,
  addPass,
  isNonEmptyString,
  resolveTrv12Mode,
  validateBuyerFinderFeesTag,
  validateFulfillmentStops,
  validatePramaanContext,
  validateSettlementTermsTag,
} from "./pramaanChecks";
import { saveTrv12State } from "./trv12State";

export default async function search(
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

    validatePramaanContext(context, "search", mode, result);

    if (!message || typeof message !== "object" || !message.intent) {
      addFail(result, "Verify the presence of 'message.intent' object");
      await saveFromElement(element, sessionID, flowId, "jsonRequest");
      return result;
    }
    addPass(result, "Verify the presence of 'message.intent' object");

    const intent = message.intent;

    // Airline category check
    if (mode === "AIRLINE") {
      if (isNonEmptyString(intent.category?.descriptor?.code)) {
        addPass(
          result,
          `'message.intent.category.descriptor.code' is '${intent.category.descriptor.code}'`
        );
      } else if (intent.category) {
        addFail(result, "'message.intent.category.descriptor.code' should be a non-empty string");
      }
    }

    // Provider (Intercity Step III) / Items (Airline)
    if (intent.provider) {
      if (mode === "INTERCITY" && isNonEmptyString(intent.provider.id)) {
        addPass(result, "'message.intent.provider.id' is valid");
      }
      if (Array.isArray(intent.provider.items)) {
        intent.provider.items.forEach((item: any, idx: number) => {
          if (!isNonEmptyString(item?.descriptor?.name) && !isNonEmptyString(item?.descriptor?.code)) {
            addFail(
              result,
              `'message.intent.provider.items[${idx}].descriptor' should have non-empty 'name' or 'code'`
            );
          } else {
            addPass(result, `'message.intent.provider.items[${idx}].descriptor' is valid`);
          }
          if (item?.quantity?.selected?.count !== undefined) {
            if (typeof item.quantity.selected.count !== "number" || item.quantity.selected.count < 0) {
              addFail(
                result,
                `'message.intent.provider.items[${idx}].quantity.selected.count' should be a non-negative number`
              );
            } else {
              addPass(
                result,
                `'message.intent.provider.items[${idx}].quantity.selected.count' is valid`
              );
            }
          }
        });
      }
    }

    // Fulfillment
    const fulfillment = intent.fulfillment;
    if (!fulfillment || typeof fulfillment !== "object") {
      addFail(result, "Verify the presence of 'message.intent.fulfillment' object");
    } else {
      addPass(result, "Verify the presence of 'message.intent.fulfillment' object");

      if (mode === "AIRLINE") {
        validateFulfillmentStops(fulfillment.stops, "message.intent.fulfillment", result, {
          requireLocationCode: true,
        });
        if (fulfillment.vehicle) {
          if (fulfillment.vehicle.category === "AIRLINE") {
            addPass(result, "'message.intent.fulfillment.vehicle.category' is 'AIRLINE'");
          } else {
            addFail(
              result,
              `'message.intent.fulfillment.vehicle.category' should be 'AIRLINE', got '${fulfillment.vehicle.category}'`
            );
          }
        } else {
          addFail(result, "'message.intent.fulfillment.vehicle' should be an object");
        }
      } else {
        // Intercity Step I, II, III
        const isStep3 = Boolean(intent.provider?.id && fulfillment.id);
        validateFulfillmentStops(fulfillment.stops, "message.intent.fulfillment", result, {
          requireLocationCode: true,
          requireStopType: Array.isArray(fulfillment.stops) && fulfillment.stops.some((s: any) => s?.type),
          allowedStopTypes: ["START", "PICKUP", "DROP", "END", "INTERMEDIATE_STOP", "TRANSIT_STOP"],
        });
        if (isStep3) {
          if (!isNonEmptyString(fulfillment.id)) {
            addFail(result, "'message.intent.fulfillment.id' should be a non-empty string in step III search");
          } else {
            addPass(result, "'message.intent.fulfillment.id' is present for step III search");
          }
        }
        if (fulfillment.vehicle) {
          const validCats = ["BUS", "AIRLINE", "CAB", "AUTO_RICKSHAW", "METRO"];
          if (validCats.includes(fulfillment.vehicle.category)) {
            addPass(
              result,
              `'message.intent.fulfillment.vehicle.category' (${fulfillment.vehicle.category}) is valid`
            );
          } else {
            addFail(
              result,
              `'message.intent.fulfillment.vehicle.category' should be one of [${validCats.join(", ")}], got '${fulfillment.vehicle.category}'`
            );
          }
        }
      }
    }

    // Payment
    const payment = intent.payment;
    if (!payment || typeof payment !== "object") {
      addFail(result, "Verify the presence of 'message.intent.payment' object");
    } else {
      addPass(result, "Verify the presence of 'message.intent.payment' object");
      const bffTag = validateBuyerFinderFeesTag(
        payment.tags,
        "message.intent.payment",
        result,
        false,
        mode
      );
      if (bffTag) {
        await saveTrv12State(sessionID, context?.transaction_id, "bff_tag", { tag: bffTag });
      }
      if (mode === "AIRLINE") {
        const hasSettlement =
          Array.isArray(payment.tags) &&
          payment.tags.some((t: any) => t?.descriptor?.code === "SETTLEMENT_TERMS");
        if (hasSettlement) {
          validateSettlementTermsTag(
            payment.tags,
            "message.intent.payment",
            result,
            airlineSettlementCodes(payment.tags, ["STATIC_TERMS"])
          );
        }
      }
    }

    await saveFromElement(element, sessionID, flowId, "jsonRequest");
  } catch (err: any) {
    addFail(result, `Unexpected error during search validation: ${err?.message || String(err)}`);
  }

  return result;
}
