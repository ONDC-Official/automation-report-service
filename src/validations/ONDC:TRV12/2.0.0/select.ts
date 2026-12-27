import { Payload, TestResult } from "../../../types/payload";
import { saveFromElement } from "../../../utils/specLoader";
import {
  addFail,
  addPass,
  isNonEmptyString,
  resolveTrv12Mode,
  validatePramaanContext,
  validateSeatGridTag,
} from "./pramaanChecks";
import { fetchTrv12State, saveTrv12State } from "./trv12State";

export default async function select(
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

    validatePramaanContext(context, "select", mode, result);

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
        // The airline contract may select an item by parent_item_id alone.
        const itemId = item?.id || (mode === "AIRLINE" ? item?.parent_item_id : undefined);
        if (!isNonEmptyString(itemId)) {
          addFail(result, `'${iPath}.id' should be a non-empty string`);
        } else {
          addPass(result, `'${iPath}.id' (${itemId}) is valid`);
        }
        if (item?.quantity?.selected?.count !== undefined) {
          if (typeof item.quantity.selected.count !== "number" || item.quantity.selected.count < 0) {
            addFail(result, `'${iPath}.quantity.selected.count' should be a non-negative number`);
          } else {
            addPass(result, `'${iPath}.quantity.selected.count' is valid`);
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

    // Fulfillments & step detection
    const prevSelect = await fetchTrv12State(sessionID, context?.transaction_id, "select_step");
    const fulfillments: any[] = Array.isArray(order.fulfillments) ? order.fulfillments : [];
    const hasSeatGrid = fulfillments.some(
      (f: any) =>
        f?.type === "TICKET" ||
        (Array.isArray(f?.tags) && f.tags.some((t: any) => t?.descriptor?.code === "SEAT_GRID"))
    );
    const isStep2 = hasSeatGrid || Boolean(prevSelect?.step1Done);

    if (fulfillments.length > 0) {
      addPass(result, "'message.order.fulfillments' is present");
      fulfillments.forEach((ful: any, fIdx: number) => {
        const fPath = `message.order.fulfillments[${fIdx}]`;
        if (!isNonEmptyString(ful?.id)) {
          addFail(result, `'${fPath}.id' should be a non-empty string`);
        } else {
          addPass(result, `'${fPath}.id' is valid`);
        }

        if (isStep2 && Array.isArray(ful.tags)) {
          ful.tags.forEach((tag: any, tIdx: number) => {
            if (tag?.descriptor?.code === "SEAT_GRID") {
              validateSeatGridTag(
                tag,
                `${fPath}.tags[${tIdx}]`,
                mode === "AIRLINE"
                  ? { requireSelected: true, mode }
                  : { requireSelected: true, requireItemId: true },
                result
              );
            }
          });
        }
      });
    } else if (mode === "AIRLINE") {
      addFail(result, "'message.order.fulfillments' should be a non-empty array");
    }

    await saveTrv12State(sessionID, context?.transaction_id, "select_step", {
      step1Done: true,
      step2Done: isStep2,
    });
    await saveFromElement(element, sessionID, flowId, "jsonRequest");
  } catch (err: any) {
    addFail(result, `Unexpected error during select validation: ${err?.message || String(err)}`);
  }

  return result;
}
