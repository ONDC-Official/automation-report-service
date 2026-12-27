import { TestResult, Payload } from "../../../types/payload";

export type Trv12Mode = "AIRLINE" | "INTERCITY";

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_TIMESTAMP_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z$/;
const ISO_DURATION_REGEX = /^P(?:\d+Y)?(?:\d+M)?(?:\d+W)?(?:\d+D)?(?:T(?:\d+H)?(?:\d+M)?(?:\d+(?:\.\d+)?S)?)?$/;
const URL_REGEX = /^https?:\/\/.+/i;

export function addPass(result: TestResult, msg: string): void {
  if (!result.passed.includes(msg)) {
    result.passed.push(msg);
  }
}

export function addFail(result: TestResult, msg: string): void {
  if (!result.failed.includes(msg)) {
    result.failed.push(msg);
  }
}

export function isNonEmptyString(val: any): val is string {
  return typeof val === "string" && val.trim().length > 0;
}

export function isValidIsoDuration(val: any): boolean {
  return typeof val === "string" && val.length > 1 && ISO_DURATION_REGEX.test(val);
}

export function isValidUrl(val: any): boolean {
  if (!isNonEmptyString(val) || !URL_REGEX.test(val)) return false;
  try {
    new URL(val);
    return true;
  } catch {
    return false;
  }
}

/**
 * Resolves whether the current TRV12 2.0.0 transaction is AIRLINE or INTERCITY
 * using usecaseId, flowId, and payload markers.
 */
export function resolveTrv12Mode(
  element: Payload,
  flowId?: string,
  usecaseId?: string
): Trv12Mode {
  const uc = (usecaseId || "").toLowerCase();
  if (uc.includes("intercity")) return "INTERCITY";
  if (uc.includes("airline")) return "AIRLINE";

  const fid = (flowId || "").toLowerCase();
  if (fid.includes("intercity")) return "INTERCITY";
  if (fid.includes("airline") || fid.includes("purchase journey") || fid.includes("cancellation by")) {
    return "AIRLINE";
  }

  const msg = element?.jsonRequest?.message;
  const intentCat = msg?.intent?.category?.descriptor?.code;
  if (intentCat === "BUS") return "INTERCITY";
  if (intentCat === "AIRLINE") return "AIRLINE";

  const intentVehicle = msg?.intent?.fulfillment?.vehicle?.category;
  if (intentVehicle === "BUS") return "INTERCITY";
  if (intentVehicle === "AIRLINE") return "AIRLINE";

  const fulfillments: any[] =
    msg?.order?.fulfillments ||
    msg?.catalog?.providers?.flatMap((p: any) => p?.fulfillments || []) ||
    [];
  for (const f of fulfillments) {
    if (f?.vehicle?.category === "BUS") return "INTERCITY";
    if (f?.vehicle?.category === "AIRLINE") return "AIRLINE";
  }

  const items: any[] =
    msg?.order?.items ||
    msg?.catalog?.providers?.flatMap((p: any) => p?.items || []) ||
    [];
  for (const item of items) {
    const code = item?.descriptor?.code;
    if (["ADULT_TICKET", "CHILD_TICKET", "INFANT_TICKET"].includes(code)) return "AIRLINE";
    if (["SJT", "SFSJT", "RJT", "PASS", "RIDE", "SEAT", "NON_STOP", "CONNECT"].includes(code)) {
      return "INTERCITY";
    }
  }

  return "AIRLINE";
}

/**
 * Port of Pramaan buyerNPTestAPI/src/helper/utils.js calculateSettlementAmountMobility.
 */
export function calculateSettlementAmountMobility(
  collectedBy: string,
  quotePrice: number | string,
  buyerFinderFeeTag: any
): number {
  const numericPrice = typeof quotePrice === "string" ? parseFloat(quotePrice) : quotePrice;
  if (!Number.isFinite(numericPrice)) return 0;

  let bffType = "";
  let bffValue = 0;
  let inferredType = "";

  const list: any[] = buyerFinderFeeTag?.list || [];
  for (const item of list) {
    const code = item?.descriptor?.code;
    if (code === "BUYER_FINDER_FEES_TYPE") {
      bffType = (item.value || "").toLowerCase();
    } else if (code === "BUYER_FINDER_FEES_AMOUNT" || code === "BUYER_FINDER_FEES_PERCENTAGE") {
      const parsed = parseFloat(item.value);
      if (Number.isFinite(parsed)) bffValue = parsed;
      inferredType = code === "BUYER_FINDER_FEES_AMOUNT" ? "amount" : "percent";
    }
  }
  bffType = bffType || inferredType;

  let bffAmount = 0;
  if (bffType === "percent" || bffType === "percent-annualized") {
    bffAmount = (numericPrice * bffValue) / 100;
  } else if (bffType === "amount") {
    bffAmount = bffValue;
  }

  if (collectedBy === "BAP") {
    return numericPrice - bffAmount;
  }
  return bffAmount;
}

/**
 * Pramaan context validation for ONDC:TRV12 (v2.0.0) across Buyer NP and Seller NP suites.
 */
export function validatePramaanContext(
  context: any,
  expectedAction: string,
  mode: Trv12Mode,
  result: TestResult
): void {
  if (!context || typeof context !== "object") {
    addFail(result, "Verify the presence of 'context' object");
    return;
  }
  addPass(result, "Verify the presence of 'context' object");

  // domain
  if (context.domain === "ONDC:TRV12") {
    addPass(result, "'context.domain' should be a string and equal to 'ONDC:TRV12'");
  } else {
    addFail(result, `'context.domain' should be equal to 'ONDC:TRV12', got '${context.domain}'`);
  }

  // version
  if (context.version === "2.0.0") {
    addPass(result, "'context.version' should be '2.0.0'");
  } else {
    addFail(result, `'context.version' should be '2.0.0', got '${context.version}'`);
  }

  // action
  if (context.action === expectedAction) {
    addPass(result, `'context.action' should be '${expectedAction}'`);
  } else {
    addFail(result, `'context.action' should be '${expectedAction}', got '${context.action}'`);
  }

  // location
  if (!context.location || typeof context.location !== "object") {
    addFail(result, "'context.location' should be an object");
  } else {
    addPass(result, "'context.location' should be an object");

    if (context.location.country?.code === "IND") {
      addPass(result, "'context.location.country.code' should be 'IND'");
    } else {
      addFail(
        result,
        `'context.location.country.code' should be 'IND', got '${context.location.country?.code}'`
      );
    }

    if (context.location.city) {
      if (isNonEmptyString(context.location.city.code)) {
        addPass(result, "'context.location.city.code' should be a non-empty string");
      } else {
        addFail(result, "'context.location.city.code' should be a non-empty string");
      }
    } else if (mode === "AIRLINE") {
      addFail(result, "'context.location.city' should be an object with non-empty 'code'");
    }
  }

  // timestamp
  if (isNonEmptyString(context.timestamp) && ISO_TIMESTAMP_REGEX.test(context.timestamp)) {
    addPass(result, "'context.timestamp' should be a valid ISO 8601 UTC timestamp");
  } else {
    addFail(result, `'context.timestamp' should be a valid ISO 8601 UTC timestamp, got '${context.timestamp}'`);
  }

  // bap_id & bap_uri
  if (isNonEmptyString(context.bap_id)) {
    addPass(result, "'context.bap_id' should be a non-empty string");
  } else {
    addFail(result, "'context.bap_id' should be a non-empty string");
  }

  if (isValidUrl(context.bap_uri)) {
    addPass(result, "'context.bap_uri' should be a valid URL string");
  } else {
    addFail(result, `'context.bap_uri' should be a valid URL string, got '${context.bap_uri}'`);
  }

  // bpp_id & bpp_uri (required for every action except search)
  if (expectedAction !== "search") {
    if (isNonEmptyString(context.bpp_id)) {
      addPass(result, "'context.bpp_id' should be a non-empty string");
    } else {
      addFail(result, "'context.bpp_id' should be a non-empty string");
    }

    if (isValidUrl(context.bpp_uri)) {
      addPass(result, "'context.bpp_uri' should be a valid URL string");
    } else {
      addFail(result, `'context.bpp_uri' should be a valid URL string, got '${context.bpp_uri}'`);
    }
  }

  // transaction_id & message_id
  if (isNonEmptyString(context.transaction_id) && UUID_REGEX.test(context.transaction_id)) {
    addPass(result, "'context.transaction_id' should be a valid UUID string");
  } else if (isNonEmptyString(context.transaction_id)) {
    addFail(result, `'context.transaction_id' should match UUID format, got '${context.transaction_id}'`);
  } else {
    addFail(result, "'context.transaction_id' should be a non-empty UUID string");
  }

  if (isNonEmptyString(context.message_id) && UUID_REGEX.test(context.message_id)) {
    addPass(result, "'context.message_id' should be a valid UUID string");
  } else if (isNonEmptyString(context.message_id)) {
    addFail(result, `'context.message_id' should match UUID format, got '${context.message_id}'`);
  } else {
    addFail(result, "'context.message_id' should be a non-empty UUID string");
  }

  // ttl
  if (isValidIsoDuration(context.ttl)) {
    addPass(result, "'context.ttl' should be a valid ISO 8601 duration");
  } else {
    addFail(result, `'context.ttl' should be a valid ISO 8601 duration, got '${context.ttl}'`);
  }
}

/**
 * Validates a tag list contains all required descriptor.code entries with non-empty string values.
 */
export function validateTagListCodes(
  tag: any,
  requiredCodes: string[],
  pathPrefix: string,
  result: TestResult,
  options?: { requireDisplayBoolean?: boolean }
): void {
  if (!tag || typeof tag !== "object") {
    addFail(result, `'${pathPrefix}' should be an object`);
    return;
  }

  if (!tag.descriptor || !isNonEmptyString(tag.descriptor.code)) {
    addFail(result, `'${pathPrefix}.descriptor.code' should be a non-empty string`);
  }

  if (options?.requireDisplayBoolean && typeof tag.display !== "boolean") {
    addFail(result, `'${pathPrefix}.display' should be a boolean`);
  }

  if (!Array.isArray(tag.list) || tag.list.length === 0) {
    addFail(result, `'${pathPrefix}.list' should be a non-empty array`);
    return;
  }

  for (const code of requiredCodes) {
    const idx = tag.list.findIndex((li: any) => li?.descriptor?.code === code);
    if (idx === -1) {
      addFail(result, `'${pathPrefix}.list' should contain an entry with descriptor.code '${code}'`);
    } else {
      const li = tag.list[idx];
      if (!isNonEmptyString(li?.value)) {
        addFail(result, `'${pathPrefix}.list[${idx}].value' (${code}) should be a non-empty string`);
      } else {
        addPass(result, `'${pathPrefix}.list[${idx}]' (${code}) is valid`);
      }
    }
  }
}

/**
 * Validates BUYER_FINDER_FEES tag in payments/intent.payment tags and returns the tag if found.
 */
export function validateBuyerFinderFeesTag(
  tags: any[] | undefined,
  pathPrefix: string,
  result: TestResult,
  requireDisplayFalse = false,
  mode?: Trv12Mode
): any | undefined {
  if (!Array.isArray(tags)) {
    addFail(result, `'${pathPrefix}.tags' should be an array`);
    return undefined;
  }

  const tagIdx = tags.findIndex((t: any) => t?.descriptor?.code === "BUYER_FINDER_FEES");
  if (tagIdx === -1) {
    addFail(result, `'${pathPrefix}.tags' should contain 'BUYER_FINDER_FEES'`);
    return undefined;
  }

  const tag = tags[tagIdx];
  addPass(result, `'${pathPrefix}.tags[${tagIdx}]' contains 'BUYER_FINDER_FEES'`);

  if (requireDisplayFalse && tag.display !== false) {
    addFail(result, `'${pathPrefix}.tags[${tagIdx}].display' should be false`);
  }

  const bffTypeItem = Array.isArray(tag.list)
    ? tag.list.find((l: any) => l?.descriptor?.code === "BUYER_FINDER_FEES_TYPE")
    : undefined;
  let bffType = bffTypeItem?.value;
  // Both specs may identify the fee by its value code alone, without BUYER_FINDER_FEES_TYPE.
  if (!bffTypeItem && mode && Array.isArray(tag.list)) {
    const codes = tag.list.map((l: any) => l?.descriptor?.code);
    if (codes.includes("BUYER_FINDER_FEES_PERCENTAGE")) {
      validateTagListCodes(tag, ["BUYER_FINDER_FEES_PERCENTAGE"], `${pathPrefix}.tags[${tagIdx}]`, result);
      return tag;
    }
    if (codes.includes("BUYER_FINDER_FEES_AMOUNT")) {
      validateTagListCodes(tag, ["BUYER_FINDER_FEES_AMOUNT"], `${pathPrefix}.tags[${tagIdx}]`, result);
      return tag;
    }
  }
  if (!isNonEmptyString(bffType) || !["amount", "percent", "percent-annualized"].includes(bffType)) {
    addFail(
      result,
      `'${pathPrefix}.tags[${tagIdx}].list' should contain valid 'BUYER_FINDER_FEES_TYPE' ('amount', 'percent', or 'percent-annualized')`
    );
  } else {
    const valueCode =
      bffType === "amount" ? "BUYER_FINDER_FEES_AMOUNT" : "BUYER_FINDER_FEES_PERCENTAGE";
    validateTagListCodes(tag, ["BUYER_FINDER_FEES_TYPE", valueCode], `${pathPrefix}.tags[${tagIdx}]`, result);
  }

  return tag;
}

export const SETTLEMENT_CODES = [
  "SETTLEMENT_WINDOW",
  "SETTLEMENT_BASIS",
  "SETTLEMENT_TYPE",
  "MANDATORY_ARBITRATION",
  "COURT_JURISDICTION",
  "DELAY_INTEREST",
  "STATIC_TERMS",
  "SETTLEMENT_AMOUNT",
];

/**
 * The airline contract sends a different subset of settlement codes on each call, so require only
 * the codes in `always` and check the values of whatever else is sent.
 */
export function airlineSettlementCodes(tags: any[] | undefined, always: string[]): string[] {
  const sent: string[] = (Array.isArray(tags) ? tags : [])
    .find((t: any) => t?.descriptor?.code === "SETTLEMENT_TERMS")
    ?.list?.map((l: any) => l?.descriptor?.code)
    .filter((c: any) => SETTLEMENT_CODES.includes(c)) || [];
  const codes = Array.from(new Set([...always, ...sent]));
  return codes.length ? codes : ["STATIC_TERMS"];
}

/**
 * Validates SETTLEMENT_TERMS tag in payment tags.
 */
export function validateSettlementTermsTag(
  tags: any[] | undefined,
  pathPrefix: string,
  result: TestResult,
  requiredCodes: string[],
  expectedSettlementAmount?: number
): any | undefined {
  if (!Array.isArray(tags)) {
    addFail(result, `'${pathPrefix}.tags' should be an array`);
    return undefined;
  }

  const tagIdx = tags.findIndex((t: any) => t?.descriptor?.code === "SETTLEMENT_TERMS");
  if (tagIdx === -1) {
    addFail(result, `'${pathPrefix}.tags' should contain 'SETTLEMENT_TERMS'`);
    return undefined;
  }

  const tag = tags[tagIdx];
  addPass(result, `'${pathPrefix}.tags[${tagIdx}]' contains 'SETTLEMENT_TERMS'`);
  validateTagListCodes(tag, requiredCodes, `${pathPrefix}.tags[${tagIdx}]`, result);

  if (
    expectedSettlementAmount !== undefined &&
    Number.isFinite(expectedSettlementAmount) &&
    Array.isArray(tag.list)
  ) {
    const saItem = tag.list.find((l: any) => l?.descriptor?.code === "SETTLEMENT_AMOUNT");
    if (saItem && isNonEmptyString(saItem.value)) {
      const actual = parseFloat(saItem.value);
      const validValues = [
        expectedSettlementAmount.toFixed(2),
        Math.floor(expectedSettlementAmount).toFixed(2),
        Math.ceil(expectedSettlementAmount).toFixed(2),
        String(Math.floor(expectedSettlementAmount)),
        String(Math.ceil(expectedSettlementAmount)),
      ];
      const matchesNumeric = Math.abs(actual - expectedSettlementAmount) <= 1;
      if (validValues.includes(saItem.value) || matchesNumeric) {
        addPass(
          result,
          `'${pathPrefix}.tags[${tagIdx}].SETTLEMENT_AMOUNT' (${saItem.value}) matches calculated settlement (${expectedSettlementAmount.toFixed(2)})`
        );
      } else {
        addFail(
          result,
          `'${pathPrefix}.tags[${tagIdx}].SETTLEMENT_AMOUNT' expected ~${expectedSettlementAmount.toFixed(2)}, got '${saItem.value}'`
        );
      }
    }
  }

  return tag;
}

/**
 * Validates stop location & time structure across Airline & Intercity fulfillments.
 */
export function validateFulfillmentStops(
  stops: any,
  pathPrefix: string,
  result: TestResult,
  options?: {
    requireLocationCode?: boolean;
    requireStopType?: boolean;
    mode?: Trv12Mode;
    allowedStopTypes?: string[];
    requireTimeTimestamp?: boolean;
    requireAuthorization?: boolean;
  }
): void {
  if (!Array.isArray(stops) || stops.length === 0) {
    addFail(result, `'${pathPrefix}.stops' should be a non-empty array`);
    return;
  }
  addPass(result, `'${pathPrefix}.stops' is a non-empty array`);

  stops.forEach((stop: any, sIdx: number) => {
    const sPath = `${pathPrefix}.stops[${sIdx}]`;
    if (!stop || typeof stop !== "object") {
      addFail(result, `'${sPath}' should be an object`);
      return;
    }

    if (options?.requireStopType) {
      if (!isNonEmptyString(stop.type)) {
        addFail(result, `'${sPath}.type' should be a non-empty string`);
      } else if (options.allowedStopTypes && !options.allowedStopTypes.includes(stop.type)) {
        addFail(
          result,
          `'${sPath}.type' should be one of [${options.allowedStopTypes.join(", ")}], got '${stop.type}'`
        );
      }
    }

    if (stop.location) {
      if (options?.requireLocationCode && !isNonEmptyString(stop.location?.descriptor?.code)) {
        addFail(result, `'${sPath}.location.descriptor.code' should be a non-empty string`);
      } else if (isNonEmptyString(stop.location?.descriptor?.code)) {
        addPass(result, `'${sPath}.location.descriptor.code' (${stop.location.descriptor.code}) is valid`);
      }
    }

    if (options?.requireTimeTimestamp && stop.type !== "INTERMEDIATE_STOP") {
      if (stop.time && !isNonEmptyString(stop.time.timestamp) && !stop.time.range) {
        addFail(result, `'${sPath}.time.timestamp' or 'time.range' should be present`);
      }
    }

    if (options?.requireAuthorization && stop.authorization) {
      const auth = stop.authorization;
      const authTypes = options.mode === "INTERCITY" ? ["OTP", "QR", "PNR"] : ["OTP", "QR"];
      if (!isNonEmptyString(auth.type) || !authTypes.includes(auth.type)) {
        addFail(
          result,
          `'${sPath}.authorization.type' should be one of [${authTypes.join(", ")}], got '${auth.type}'`
        );
      } else if (!isNonEmptyString(auth.token)) {
        addFail(result, `'${sPath}.authorization.token' should be a non-empty string`);
      } else {
        addPass(result, `'${sPath}.authorization' (${auth.type}) is valid`);
      }
    }
  });
}

/**
 * Validates customer person & contact object on fulfillment.
 */
export function validateFulfillmentCustomer(
  customer: any,
  pathPrefix: string,
  mode: Trv12Mode,
  result: TestResult
): void {
  if (!customer || typeof customer !== "object") {
    addFail(result, `'${pathPrefix}.customer' should be an object`);
    return;
  }
  addPass(result, `'${pathPrefix}.customer' should be an object`);

  if (!customer.person || typeof customer.person !== "object") {
    addFail(result, `'${pathPrefix}.customer.person' should be an object`);
  } else {
    if (!isNonEmptyString(customer.person.name)) {
      addFail(result, `'${pathPrefix}.customer.person.name' should be a non-empty string`);
    } else {
      addPass(result, `'${pathPrefix}.customer.person.name' is valid`);
    }

    if (customer.person.age !== undefined && !isNonEmptyString(String(customer.person.age))) {
      addFail(result, `'${pathPrefix}.customer.person.age' should be non-empty`);
    } else if (mode === "INTERCITY" && customer.person.age === undefined) {
      addFail(result, `'${pathPrefix}.customer.person.age' should be present`);
    }

    if (customer.person.gender !== undefined) {
      if (!isNonEmptyString(customer.person.gender)) {
        addFail(result, `'${pathPrefix}.customer.person.gender' should be a non-empty string`);
      }
    } else if (mode === "INTERCITY") {
      addFail(result, `'${pathPrefix}.customer.person.gender' should be present`);
    }
  }

  if (customer.contact) {
    if (!isNonEmptyString(customer.contact.phone)) {
      addFail(result, `'${pathPrefix}.customer.contact.phone' should be a non-empty string`);
    } else {
      addPass(result, `'${pathPrefix}.customer.contact.phone' is valid`);
    }
  }
}

/**
 * Validates order.quote, breakup items, tax tags, and breakup sum parity.
 */
export function validateOrderQuote(
  quote: any,
  allowedTitles: string[],
  result: TestResult,
  options?: {
    checkSum?: boolean;
    checkTaxTags?: boolean;
    mode?: Trv12Mode;
  }
): void {
  if (!quote || typeof quote !== "object") {
    addFail(result, "'message.order.quote' should be an object");
    return;
  }
  addPass(result, "'message.order.quote' should be an object");

  if (!quote.price || typeof quote.price !== "object") {
    addFail(result, "'message.order.quote.price' should be an object");
  } else {
    if (quote.price.currency !== "INR") {
      addFail(result, `'message.order.quote.price.currency' should be 'INR', got '${quote.price.currency}'`);
    } else {
      addPass(result, "'message.order.quote.price.currency' is 'INR'");
    }
    if (!isNonEmptyString(quote.price.value) || Number.isNaN(Number(quote.price.value))) {
      addFail(result, "'message.order.quote.price.value' should be a numeric string");
    } else {
      addPass(result, `'message.order.quote.price.value' (${quote.price.value}) is valid`);
    }
  }

  if (!Array.isArray(quote.breakup) || quote.breakup.length === 0) {
    addFail(result, "'message.order.quote.breakup' should be a non-empty array");
    return;
  }
  addPass(result, "'message.order.quote.breakup' is a non-empty array");

  const extraTitle = { INTERCITY: "SELLER_FEES", AIRLINE: "OTHER_CHARGES" };
  const titles = options?.mode ? [...allowedTitles, extraTitle[options.mode]] : allowedTitles;

  let breakupSum = 0;
  quote.breakup.forEach((b: any, bIdx: number) => {
    const bPath = `message.order.quote.breakup[${bIdx}]`;
    if (!b || typeof b !== "object") {
      addFail(result, `'${bPath}' should be an object`);
      return;
    }

    if (!isNonEmptyString(b.title) || !titles.includes(b.title)) {
      addFail(
        result,
        `'${bPath}.title' should be one of [${titles.join(", ")}], got '${b.title}'`
      );
    } else {
      addPass(result, `'${bPath}.title' is '${b.title}'`);
    }

    // The airline contract lists OTHER_CHARGES components in item.tags, without a line price.
    const isUnpricedCharges = options?.mode === "AIRLINE" && b.title === "OTHER_CHARGES" && !b.price;
    if (isUnpricedCharges) {
      addPass(result, `'${bPath}' (OTHER_CHARGES) is described in item.tags`);
    } else if (!b.price || !isNonEmptyString(b.price.value) || Number.isNaN(Number(b.price.value))) {
      addFail(result, `'${bPath}.price.value' should be a numeric string`);
    } else {
      const val = parseFloat(b.price.value);
      if (b.title !== "REFUND") {
        breakupSum += val;
      }
      if (b.price.currency && b.price.currency !== "INR") {
        addFail(result, `'${bPath}.price.currency' should be 'INR', got '${b.price.currency}'`);
      }
    }

    if (options?.checkTaxTags && b.title === "TAX" && Array.isArray(b.item?.tags)) {
      const taxTagIdx = b.item.tags.findIndex((t: any) => t?.descriptor?.code === "TAX");
      if (taxTagIdx !== -1) {
        const taxTag = b.item.tags[taxTagIdx];
        const expectedTaxCodes = options.mode === "AIRLINE" ? ["cgst", "sgst"] : ["CGST", "SGST"];
        if (Array.isArray(taxTag.list) && taxTag.list.length > 0) {
          // The airline contract identifies tax components by descriptor.name instead of code.
          const presentCodes = taxTag.list.map((li: any) =>
            String(
              li?.descriptor?.code || (options.mode === "AIRLINE" ? li?.descriptor?.name : "") || ""
            ).toLowerCase()
          );
          const hasAnyExpected = expectedTaxCodes.some((c) => presentCodes.includes(c.toLowerCase()));
          if (hasAnyExpected) {
            addPass(result, `'${bPath}.item.tags[${taxTagIdx}]' contains valid TAX components`);
          } else {
            addFail(result, `'${bPath}.item.tags[${taxTagIdx}].list' should contain CGST/SGST tax entries`);
          }
        }
      }
    }
  });

  if (options?.checkSum !== false && isNonEmptyString(quote.price?.value)) {
    const totalPrice = parseFloat(quote.price.value);
    const validTotals = [
      breakupSum.toFixed(2),
      Math.floor(breakupSum).toString(),
      Math.ceil(breakupSum).toString(),
      Math.floor(breakupSum).toFixed(2),
      Math.ceil(breakupSum).toFixed(2),
    ];
    if (validTotals.includes(quote.price.value) || Math.abs(totalPrice - breakupSum) <= 0.05) {
      addPass(
        result,
        `'message.order.quote.price.value' (${quote.price.value}) matches sum of breakup (${breakupSum.toFixed(2)})`
      );
    } else {
      addFail(
        result,
        `'message.order.quote.price.value' (${quote.price.value}) should equal sum of breakup (${breakupSum.toFixed(2)})`
      );
    }
  }
}

/**
 * Validates order.billing for Airline & Intercity.
 */
export function validateBilling(billing: any, mode: Trv12Mode, result: TestResult): void {
  if (!billing || typeof billing !== "object") {
    addFail(result, "'message.order.billing' should be an object");
    return;
  }
  addPass(result, "'message.order.billing' should be an object");

  if (!isNonEmptyString(billing.name)) {
    addFail(result, "'message.order.billing.name' should be a non-empty string");
  } else {
    addPass(result, "'message.order.billing.name' is valid");
  }

  if (billing.phone !== undefined && !isNonEmptyString(billing.phone)) {
    addFail(result, "'message.order.billing.phone' should be a non-empty string");
  } else if (mode === "INTERCITY" && billing.phone === undefined) {
    addFail(result, "'message.order.billing.phone' should be present");
  }

  if (billing.tax_id !== undefined && typeof billing.tax_id !== "string") {
    addFail(result, "'message.order.billing.tax_id' should be a string");
  }
}

/**
 * Validates order.cancellation_terms for Airline & Intercity.
 */
export function validateCancellationTerms(
  terms: any,
  result: TestResult,
  required = true
): void {
  if (!Array.isArray(terms)) {
    if (required) addFail(result, "'message.order.cancellation_terms' should be an array");
    return;
  }
  if (terms.length === 0) {
    if (required) addFail(result, "'message.order.cancellation_terms' should be a non-empty array");
    return;
  }
  addPass(result, "'message.order.cancellation_terms' is a non-empty array");

  const hasCancelBy = terms.some((t: any) => t?.cancel_by);
  const hasFee = terms.some((t: any) => t?.cancellation_fee);
  if (!hasCancelBy && !hasFee) {
    addFail(
      result,
      "'message.order.cancellation_terms' should contain 'cancel_by' or 'cancellation_fee' details"
    );
  }

  terms.forEach((term: any, idx: number) => {
    if (term?.cancel_by) {
      if (!isNonEmptyString(term.cancel_by.duration)) {
        addFail(result, `'message.order.cancellation_terms[${idx}].cancel_by.duration' should be a string`);
      } else {
        addPass(result, `'message.order.cancellation_terms[${idx}].cancel_by.duration' is valid`);
      }
    }
    if (term?.cancellation_fee) {
      if (
        !isNonEmptyString(term.cancellation_fee.percentage) &&
        !isNonEmptyString(term.cancellation_fee.amount?.value)
      ) {
        addFail(
          result,
          `'message.order.cancellation_terms[${idx}].cancellation_fee' should have 'percentage' or 'amount.value'`
        );
      } else {
        addPass(result, `'message.order.cancellation_terms[${idx}].cancellation_fee' is valid`);
      }
    }
  });
}

/**
 * Validates Airline order.documents (tickets/QR codes).
 */
export function validateOrderDocuments(documents: any, result: TestResult): void {
  if (!Array.isArray(documents) || documents.length === 0) {
    addFail(result, "'message.order.documents' should be a non-empty array");
    return;
  }
  addPass(result, "'message.order.documents' is a non-empty array");

  documents.forEach((doc: any, idx: number) => {
    const dPath = `message.order.documents[${idx}]`;
    if (!isNonEmptyString(doc?.descriptor?.code)) {
      addFail(result, `'${dPath}.descriptor.code' should be a non-empty string`);
    }
    if (!isNonEmptyString(doc?.mime_type)) {
      addFail(result, `'${dPath}.mime_type' should be a non-empty string`);
    }
    if (!isNonEmptyString(doc?.url)) {
      addFail(result, `'${dPath}.url' should be a non-empty string`);
    } else {
      addPass(result, `'${dPath}' (${doc?.descriptor?.code}) is valid`);
    }
  });
}

/**
 * Validates SEAT_GRID tag structure on TICKET fulfillments.
 */
export function validateSeatGridTag(
  tag: any,
  pathPrefix: string,
  options: {
    requireSelected?: boolean;
    requireSeatPrice?: boolean;
    requireItemId?: boolean;
    mode?: Trv12Mode;
  },
  result: TestResult
): void {
  // The airline contract names the seat number SEAT_NUMBER on some calls and NUMBER on others.
  const usesSeatNumber =
    options.mode === "AIRLINE" &&
    Array.isArray(tag?.list) &&
    tag.list.some((l: any) => l?.descriptor?.code === "SEAT_NUMBER");
  const required = [usesSeatNumber ? "SEAT_NUMBER" : "NUMBER"];
  if (options.requireSelected) required.push("SELECTED");
  if (options.requireSeatPrice) required.push("SEAT_PRICE");
  if (options.requireItemId) required.push("ITEM_ID");
  validateTagListCodes(tag, required, pathPrefix, result);
}
