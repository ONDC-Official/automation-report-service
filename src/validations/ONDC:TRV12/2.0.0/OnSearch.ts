import { Payload, TestResult } from "../../../types/payload";
import { saveFromElement } from "../../../utils/specLoader";
import {
  SETTLEMENT_CODES,
  addFail,
  addPass,
  isNonEmptyString,
  resolveTrv12Mode,
  airlineSettlementCodes,
  validateBuyerFinderFeesTag,
  validateFulfillmentStops,
  validatePramaanContext,
  validateSettlementTermsTag,
  validateSeatGridTag,
  validateTagListCodes,
} from "./pramaanChecks";
import { saveTrv12State } from "./trv12State";

export default async function OnSearch(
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

    validatePramaanContext(context, "on_search", mode, result);

    const catalog = message?.catalog;
    if (!catalog || typeof catalog !== "object") {
      addFail(result, "Verify the presence of 'message.catalog' object");
      await saveFromElement(element, sessionID, flowId, "jsonRequest");
      return result;
    }
    addPass(result, "Verify the presence of 'message.catalog' object");

    // catalog.descriptor
    if (!catalog.descriptor || typeof catalog.descriptor !== "object") {
      addFail(result, "'message.catalog.descriptor' should be an object");
    } else {
      if (!isNonEmptyString(catalog.descriptor.name)) {
        addFail(result, "'message.catalog.descriptor.name' should be a non-empty string");
      } else {
        addPass(result, `'message.catalog.descriptor.name' (${catalog.descriptor.name}) is valid`);
      }
      if (Array.isArray(catalog.descriptor.images)) {
        catalog.descriptor.images.forEach((img: any, imgIdx: number) => {
          if (!isNonEmptyString(img?.url)) {
            addFail(result, `'message.catalog.descriptor.images[${imgIdx}].url' should be non-empty`);
          }
          if (mode === "AIRLINE" && img?.size_type !== undefined && !isNonEmptyString(img.size_type)) {
            addFail(result, `'message.catalog.descriptor.images[${imgIdx}].size_type' should be a string`);
          }
        });
      }
    }

    // catalog.providers
    if (!Array.isArray(catalog.providers) || catalog.providers.length === 0) {
      addFail(result, "'message.catalog.providers' should be a non-empty array");
      await saveFromElement(element, sessionID, flowId, "jsonRequest");
      return result;
    }
    addPass(result, "'message.catalog.providers' is a non-empty array");

    catalog.providers.forEach((provider: any, pIdx: number) => {
      const pPath = `message.catalog.providers[${pIdx}]`;
      if (!isNonEmptyString(provider?.id)) {
        addFail(result, `'${pPath}.id' should be a non-empty string`);
      } else {
        addPass(result, `'${pPath}.id' (${provider.id}) is valid`);
      }

      if (!provider?.descriptor || !isNonEmptyString(provider.descriptor.name)) {
        addFail(result, `'${pPath}.descriptor.name' should be a non-empty string`);
      } else {
        addPass(result, `'${pPath}.descriptor.name' is valid`);
      }

      // Categories
      if (Array.isArray(provider.categories) && provider.categories.length > 0) {
        const airlineCats = ["ECONOMY", "PREMIUM_ECONOMY", "BUSINESS", "FIRST_CLASS"];
        const intercityCats = [
          "ECONOMY",
          "PREMIUM_ECONOMY",
          "BUSINESS",
          "FIRST_CLASS",
          "PASS",
          "TICKET",
          "SEATER",
          "SEMI_SLEEPER",
          "SLEEPER",
        ];
        provider.categories.forEach((cat: any, cIdx: number) => {
          const cPath = `${pPath}.categories[${cIdx}]`;
          if (!isNonEmptyString(cat?.id)) {
            addFail(result, `'${cPath}.id' should be a non-empty string`);
          }
          const code = cat?.descriptor?.code;
          if (!isNonEmptyString(code)) {
            addFail(result, `'${cPath}.descriptor.code' should be a non-empty string`);
          } else {
            const validList = mode === "AIRLINE" ? airlineCats : intercityCats;
            if (!validList.includes(code)) {
              addFail(
                result,
                `'${cPath}.descriptor.code' should be one of [${validList.join(", ")}], got '${code}'`
              );
            } else {
              addPass(result, `'${cPath}.descriptor.code' (${code}) is valid`);
            }
          }
        });
      } else if (mode === "AIRLINE") {
        addFail(result, `'${pPath}.categories' should be a non-empty array`);
      }

      // Fulfillments
      const fulfillments: any[] = Array.isArray(provider.fulfillments) ? provider.fulfillments : [];
      // The first airline catalog only lists offerings: no fulfillments or prices until a later on_search.
      const isAirlineDiscovery =
        mode === "AIRLINE" &&
        fulfillments.length === 0 &&
        !(provider.items || []).some((i: any) => i?.fulfillment_ids?.length);
      if (isAirlineDiscovery) {
        addPass(result, `'${pPath}' is a discovery catalog without fulfillments`);
      } else if (fulfillments.length === 0) {
        addFail(result, `'${pPath}.fulfillments' should be a non-empty array`);
      } else {
        addPass(result, `'${pPath}.fulfillments' is a non-empty array`);
        const isIntercityStep3 = fulfillments.some(
          (f: any) =>
            Array.isArray(f?.tags) && f.tags.some((t: any) => t?.descriptor?.code === "SEAT_GRID")
        );

        fulfillments.forEach((ful: any, fIdx: number) => {
          const fPath = `${pPath}.fulfillments[${fIdx}]`;
          if (!isNonEmptyString(ful?.id)) {
            addFail(result, `'${fPath}.id' should be a non-empty string`);
          }

          const allowedTypes = mode === "AIRLINE" ? ["TRIP", "TICKET", "CONNECT"] : ["TRIP", "DELIVERY", "TICKET"];
          if (!isNonEmptyString(ful?.type) || !allowedTypes.includes(ful.type)) {
            addFail(
              result,
              `'${fPath}.type' should be one of [${allowedTypes.join(", ")}], got '${ful?.type}'`
            );
          }

          validateFulfillmentStops(ful.stops, fPath, result, {
            requireLocationCode: true,
          });

          if (ful.vehicle) {
            if (mode === "AIRLINE" && ful.vehicle.category !== "AIRLINE") {
              addFail(
                result,
                `'${fPath}.vehicle.category' should be 'AIRLINE', got '${ful.vehicle.category}'`
              );
            } else if (isNonEmptyString(ful.vehicle.category)) {
              addPass(result, `'${fPath}.vehicle.category' (${ful.vehicle.category}) is valid`);
            }
          }

          if (Array.isArray(ful.tags)) {
            ful.tags.forEach((tag: any, tIdx: number) => {
              const tCode = tag?.descriptor?.code;
              if (mode === "INTERCITY" && isIntercityStep3 && tCode === "SEAT_GRID") {
                validateSeatGridTag(tag, `${fPath}.tags[${tIdx}]`, { requireSelected: false }, result);
              }
              if (mode === "AIRLINE" && tCode === "INFO") {
                validateTagListCodes(tag, ["OPERATED_BY"], `${fPath}.tags[${tIdx}]`, result);
              }
            });
          }
        });
      }

      // Items
      const items: any[] = Array.isArray(provider.items) ? provider.items : [];
      const airlineItemCodes = ["ADULT_TICKET", "CHILD_TICKET", "INFANT_TICKET"];
      const intercityItemCodes = ["SJT", "SFSJT", "RJT", "PASS", "RIDE", "SEAT", "NON_STOP", "CONNECT"];

      if (items.length > 0) {
        addPass(result, `'${pPath}.items' is a non-empty array`);
        items.forEach((item: any, iIdx: number) => {
          const iPath = `${pPath}.items[${iIdx}]`;
          if (!isNonEmptyString(item?.id)) {
            addFail(result, `'${iPath}.id' should be a non-empty string`);
          }

          const dCode = item?.descriptor?.code;
          if (!isNonEmptyString(dCode)) {
            addFail(result, `'${iPath}.descriptor.code' should be a non-empty string`);
          } else {
            const validItemCodes = mode === "AIRLINE" ? airlineItemCodes : intercityItemCodes;
            if (!validItemCodes.includes(dCode)) {
              addFail(
                result,
                `'${iPath}.descriptor.code' should be one of [${validItemCodes.join(", ")}], got '${dCode}'`
              );
            }
          }

          if (isAirlineDiscovery && item?.price === undefined) {
            // priced once fulfillments are known
          } else if (!item?.price || typeof item.price !== "object") {
            addFail(result, `'${iPath}.price' should be an object`);
          } else {
            // Intercity seat listings quote a minimum/maximum range with no currency.
            const isRangeWithoutCurrency =
              mode === "INTERCITY" &&
              item.price.currency === undefined &&
              item.price.value === undefined;
            if (!isRangeWithoutCurrency && item.price.currency !== "INR") {
              addFail(result, `'${iPath}.price.currency' should be 'INR', got '${item.price.currency}'`);
            }
            const hasPriceVal =
              isNonEmptyString(item.price.value) ||
              (mode === "INTERCITY" &&
                isNonEmptyString(item.price.minimum_value) &&
                isNonEmptyString(item.price.maximum_value));
            if (!hasPriceVal) {
              addFail(
                result,
                `'${iPath}.price' should contain non-empty 'value' (or 'minimum_value'/'maximum_value' for Intercity step II)`
              );
            } else {
              addPass(result, `'${iPath}.price' is valid`);
            }
          }

          if (mode === "AIRLINE" && Array.isArray(item.add_ons)) {
            item.add_ons.forEach((addon: any, aIdx: number) => {
              if (!isNonEmptyString(addon?.id)) {
                addFail(result, `'${iPath}.add_ons[${aIdx}].id' should be a non-empty string`);
              }
              if (!isNonEmptyString(addon?.price?.value)) {
                addFail(result, `'${iPath}.add_ons[${aIdx}].price.value' should be non-empty string`);
              }
            });
          }
        });
      } else if (mode === "AIRLINE") {
        addFail(result, `'${pPath}.items' should be a non-empty array`);
      }

      // Provider payments
      if (Array.isArray(provider.payments) && provider.payments.length > 0) {
        provider.payments.forEach((pay: any, payIdx: number) => {
          const payPath = `${pPath}.payments[${payIdx}]`;
          if (pay.collected_by && !["BAP", "BPP"].includes(pay.collected_by)) {
            addFail(result, `'${payPath}.collected_by' should be 'BAP' or 'BPP'`);
          }
          if (Array.isArray(pay.tags)) {
            const hasBff = pay.tags.some((t: any) => t?.descriptor?.code === "BUYER_FINDER_FEES");
            if (hasBff) {
              validateBuyerFinderFeesTag(pay.tags, payPath, result, false, mode);
            }
            const hasSettlement = pay.tags.some((t: any) => t?.descriptor?.code === "SETTLEMENT_TERMS");
            if (hasSettlement) {
              let requiredCodes = airlineSettlementCodes(pay.tags, ["STATIC_TERMS"]);
              if (mode === "INTERCITY") {
                // Intercity accepts any of the settlement codes; check the ones that are sent.
                const sent = pay.tags
                  .find((t: any) => t?.descriptor?.code === "SETTLEMENT_TERMS")
                  ?.list?.map((l: any) => l?.descriptor?.code)
                  .filter((c: any) => SETTLEMENT_CODES.includes(c));
                requiredCodes = sent?.length ? sent : ["STATIC_TERMS"];
              }
              validateSettlementTermsTag(pay.tags, payPath, result, requiredCodes);
            }
          }
        });
      }
    });

    await saveTrv12State(sessionID, context?.transaction_id, "on_search_seen", { seen: true });
    await saveFromElement(element, sessionID, flowId, "jsonRequest");
  } catch (err: any) {
    addFail(result, `Unexpected error during on_search validation: ${err?.message || String(err)}`);
  }

  return result;
}
