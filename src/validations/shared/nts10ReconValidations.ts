import { TestResult } from "../../types/payload";

/**
 * L2 checks for RSF 2.1.0 (ONDC:NTS10) `recon` / `on_recon`.
 *
 * Schema, required-field, enum, regex and uniqueness checks are NOT repeated here: they run in the
 * external L0+L1 validation (config/validations in automation-specifications). This file adds
 *   1. payload checks L1 cannot express (one status field in recon, both in on_recon, diff_value /
 *      due_date / recon_accord placement, adjustment_amount rules, quote arithmetic, currency
 *      consistency, error shape), and
 *   2. cross-call checks against the earlier call of the same transaction
 *      (on_recon vs the recon it answers, a second recon vs the on_recon it agrees to).
 *
 * The checks are role-agnostic: they hold whether the collector/buyer or the receiver/seller sent the
 * `recon`, because only the order of the calls matters. context.bap_id / bpp_id do not swap when the
 * seller initiates, so the parties are always {bap_id, bpp_id}.
 */

type Obj = Record<string, any>;

const MONEY_FIELDS = ["amount", "commission", "withholding_amount", "tcs", "tds", "delay_amount"] as const;
const STATUS_FIELDS = ["collector_status", "receiver_status"] as const;
const STATUSES = ["SETTLED", "PENDING", "TO_BE_INITIATED"];
const TITLE_TYPES = ["item", "delivery", "tax", "packing", "misc", "discount", "outofstock", "tax_discount"];
const NEGATIVE_TITLE_TYPES = ["discount", "tax_discount"];
const ERROR_CODES = [
  "70000", "70001", "70002", "70003", "70004", "70005", "70008", "70010", "70011", "70012",
  "70014", "70015", "70017", "70018", "70019", "70020", "70021", "70030",
];

const AMOUNT_RE = /^-?\d+(\.\d{1,2})?$/;
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DURATION_RE = /^P(?=\d|T\d)(\d+Y)?(\d+M)?(\d+D)?(T(\d+H)?(\d+M)?(\d+S)?)?$/;
const CLOCK_SKEW_MS = 5 * 60 * 1000;

const isObj = (v: any): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const isText = (v: any): v is string => typeof v === "string" && v.trim() !== "";
const round2 = (n: number) => Math.round(n * 100) / 100;
const fmt = (n: number) => round2(n).toFixed(2);
const asList = (v: any): any[] => (Array.isArray(v) ? v : []);

function ok(result: TestResult, cond: boolean, pass: string, fail: string) {
  (cond ? result.passed : result.failed).push(cond ? pass : fail);
}
/** Records only a failure (for "must not" rules, where a pass line per settlement is noise). */
function bad(result: TestResult, cond: boolean, fail: string) {
  if (cond) result.failed.push(fail);
}

const firstOrder = (orders: any) => (Array.isArray(orders) ? orders[0] : orders);
const ordersOf = (message: any): Obj[] => asList(message?.orders).filter(isObj);
const findSettlement = (order: any, id: any) => asList(order?.settlements).find((s: any) => s?.id === id);
const statusFieldsOf = (s: any) => STATUS_FIELDS.filter((k) => s && k in s);
const isSettled = (s: any) => STATUS_FIELDS.some((k) => s?.[k] === "SETTLED");
const hasMoneyDiff = (s: any) => MONEY_FIELDS.some((k) => s?.[k]?.diff_value !== undefined);
const hasAdjustmentDiff = (s: any) => asList(s?.adjustment_amount).some((a: any) => a?.diff_value !== undefined);
const hasDiffValue = (s: any) => hasMoneyDiff(s) || hasAdjustmentDiff(s);
const hasError = (error: any) => isObj(error) && Object.keys(error).length > 0;

/** adjustment_amount entries are matched by ref_type + ref_id, else by position (as in the flow spec). */
const matchAdjustment = (src: any, a: any, j: number) =>
  asList(src?.adjustment_amount).find((x: any) => x?.ref_type === a?.ref_type && x?.ref_id === a?.ref_id) ??
  asList(src?.adjustment_amount)[j];

function validDate(value: any): boolean {
  const m = DATE_RE.exec(String(value));
  if (!m) return false;
  const d = new Date(Date.UTC(+m[1], +m[2] - 1, +m[3]));
  return d.getUTCFullYear() === +m[1] && d.getUTCMonth() === +m[2] - 1 && d.getUTCDate() === +m[3];
}

function checkTimestampAfter(ctx: any, source: any, label: string, result: TestResult) {
  const current = Date.parse(ctx?.timestamp);
  const previous = Date.parse(source?.timestamp);
  if (Number.isNaN(current) || Number.isNaN(previous)) return;
  ok(result, current > previous, `context.timestamp is later than the ${label}`, `context.timestamp must be later than the ${label}`);
}

// ---------------------------------------------------------------------------------------------
// Payload checks shared by recon and on_recon
// ---------------------------------------------------------------------------------------------

function checkContext(ctx: any, action: "recon" | "on_recon", result: TestResult) {
  ok(result, ctx?.action === action, `context.action is ${action}`, `context.action must be ${action}`);

  if (isText(ctx?.bap_id) && isText(ctx?.bpp_id)) {
    ok(result, ctx.bap_id !== ctx.bpp_id, "context.bap_id and context.bpp_id are different parties", "context.bap_id and context.bpp_id must be different parties");
  }
  if (isText(ctx?.transaction_id)) {
    ok(result, UUID_RE.test(ctx.transaction_id), "context.transaction_id is a valid UUID", "context.transaction_id must be a valid UUID");
  }
  if (isText(ctx?.message_id)) {
    ok(result, UUID_RE.test(ctx.message_id), "context.message_id is a valid UUID", "context.message_id must be a valid UUID");
  }
  if (isText(ctx?.timestamp)) {
    const ts = Date.parse(ctx.timestamp);
    if (Number.isNaN(ts)) result.failed.push("context.timestamp is not a valid date-time");
    else ok(result, ts <= Date.now() + CLOCK_SKEW_MS, "context.timestamp is not in the future", "context.timestamp must not be in the future");
  }
  if (isText(ctx?.ttl)) {
    ok(result, DURATION_RE.test(ctx.ttl) && ctx.ttl !== "P" && !/T$/.test(ctx.ttl), "context.ttl is a valid ISO 8601 duration", "context.ttl must be a valid ISO 8601 duration (e.g. P1D)");
  }
}

function checkQuote(order: Obj, at: string, result: TestResult) {
  const quote = order?.quote;
  if (!isObj(quote)) return;
  const currency = quote?.price?.currency;

  if (quote.ttl !== undefined) {
    ok(result, typeof quote.ttl === "string" && DURATION_RE.test(quote.ttl), `${at}.quote.ttl is a valid ISO 8601 duration`, `${at}.quote.ttl must be a valid ISO 8601 duration`);
  }
  if (quote.breakup === undefined) return;
  if (!Array.isArray(quote.breakup) || quote.breakup.length === 0) {
    result.failed.push(`${at}.quote.breakup must be a non-empty array when sent`);
    return;
  }

  let sum = 0;
  let summable = true;
  for (const [j, line] of quote.breakup.entries()) {
    const lt = `${at}.quote.breakup[${j}]`;
    if (!isObj(line)) {
      result.failed.push(`${lt} must be an object`);
      summable = false;
      continue;
    }
    bad(result, !isText(line["@ondc/org/item_id"]), `${lt}.@ondc/org/item_id is required`);
    bad(result, !isText(line.title), `${lt}.title is required`);
    bad(result, !TITLE_TYPES.includes(line["@ondc/org/title_type"]), `${lt}.@ondc/org/title_type must be one of ${TITLE_TYPES.join(", ")}`);

    const qty = line["@ondc/org/item_quantity"]?.count;
    if (qty !== undefined) {
      bad(result, !Number.isInteger(Number(qty)) || Number(qty) < 0, `${lt}.@ondc/org/item_quantity.count must be a non-negative integer`);
    }

    const price = line.price;
    if (!isObj(price) || !AMOUNT_RE.test(String(price.value))) {
      result.failed.push(`${lt}.price.value must be a decimal string`);
      summable = false;
    } else {
      bad(result, currency !== undefined && price.currency !== currency, `${lt}.price.currency (${price.currency}) must match quote.price.currency (${currency})`);
      const value = Number(price.value);
      sum += NEGATIVE_TITLE_TYPES.includes(line["@ondc/org/title_type"]) ? -Math.abs(value) : value;
    }

    const itemQuantity = line.item?.quantity;
    if (isObj(itemQuantity)) {
      const available = itemQuantity.available?.count;
      const maximum = itemQuantity.maximum?.count;
      for (const [name, v] of [["available", available], ["maximum", maximum]] as const) {
        if (v !== undefined) bad(result, !/^\d+$/.test(String(v)), `${lt}.item.quantity.${name}.count must be a non-negative integer`);
      }
      if (/^\d+$/.test(String(available)) && /^\d+$/.test(String(maximum))) {
        bad(result, Number(available) > Number(maximum), `${lt}.item.quantity.available.count must not exceed maximum.count`);
      }
    }
    const itemPrice = line.item?.price;
    if (itemPrice !== undefined) {
      bad(result, !isObj(itemPrice) || !AMOUNT_RE.test(String(itemPrice.value)), `${lt}.item.price.value must be a decimal string`);
      bad(result, isObj(itemPrice) && currency !== undefined && itemPrice.currency !== currency, `${lt}.item.price.currency must match quote.price.currency (${currency})`);
    }
  }

  const total = Number(quote?.price?.value);
  if (summable && AMOUNT_RE.test(String(quote?.price?.value))) {
    ok(
      result,
      Math.abs(round2(sum) - round2(total)) < 0.005,
      `${at}.quote.price.value equals the sum of quote.breakup (${fmt(sum)})`,
      `${at}.quote.price.value (${quote.price.value}) must equal the sum of quote.breakup prices (${fmt(sum)}; discount lines count as negative)`
    );
  }
}

function checkRemarks(s: any, at: string, result: TestResult) {
  if (s?.remarks === undefined) return;
  if (!isObj(s.remarks)) {
    result.failed.push(`${at}.remarks must be an object`);
    return;
  }
  for (const [k, v] of Object.entries(s.remarks)) {
    bad(result, !["short_desc", "long_desc"].includes(k), `${at}.remarks.${k} is not allowed (short_desc, long_desc only)`);
    bad(result, typeof v !== "string", `${at}.remarks.${k} must be a string`);
  }
}

function checkAdjustments(s: any, at: string, currency: any, result: TestResult) {
  if (s?.adjustment_amount === undefined) return;
  if (!Array.isArray(s.adjustment_amount)) {
    result.failed.push(`${at}.adjustment_amount must be an array`);
    return;
  }
  const seen = new Set<string>();
  for (const [j, a] of s.adjustment_amount.entries()) {
    const aj = `${at}.adjustment_amount[${j}]`;
    if (!isObj(a)) {
      result.failed.push(`${aj} must be an object`);
      continue;
    }
    if (a.ref_type !== "PENALTY") {
      bad(result, !isText(a.ref_id), `${aj}.ref_id is required when ref_type is ${a.ref_type}`);
    } else if (a.ref_id !== undefined) {
      bad(result, !isText(a.ref_id), `${aj}.ref_id must be a non-empty string when sent`);
    }
    bad(result, a.ref_type === "SETTLEMENT" && a.ref_id === s?.id, `${aj}.ref_id must not reference the settlement's own id`);
    bad(result, currency !== undefined && a.currency !== currency, `${aj}.currency (${a.currency}) must match the order currency (${currency})`);
    if (isText(a.ref_id)) {
      const key = `${a.ref_type}|${a.ref_id}`;
      bad(result, seen.has(key), `${aj} duplicates another adjustment_amount with the same ref_type and ref_id`);
      seen.add(key);
    }
  }
}

function checkMoneyFields(s: any, at: string, currency: any, result: TestResult) {
  for (const key of MONEY_FIELDS) {
    const m = s?.[key];
    if (m === undefined) continue;
    if (!isObj(m)) {
      result.failed.push(`${at}.${key} must be an object with currency and value`);
      continue;
    }
    bad(result, currency !== undefined && m.currency !== currency, `${at}.${key}.currency (${m.currency}) must match the order currency (${currency})`);
  }
}

/** Settlement rules common to recon and on_recon. */
function checkSettlementCommon(s: any, at: string, ctx: any, currency: any, result: TestResult) {
  if (!isObj(s)) {
    result.failed.push(`${at} must be an object`);
    return;
  }
  for (const key of ["status", "type"]) {
    bad(result, key in s, `${at}.${key} is removed in RSF 2.1.0 and must not be sent`);
  }
  for (const key of ["id", "counterparty_id", "payment_id"]) {
    bad(result, s[key] !== undefined && !isText(s[key]), `${at}.${key} must be a non-empty string`);
  }
  if (isText(s.counterparty_id) && isText(ctx?.bap_id) && isText(ctx?.bpp_id)) {
    ok(
      result,
      s.counterparty_id === ctx.bap_id || s.counterparty_id === ctx.bpp_id,
      `${at}.counterparty_id is context.bap_id or context.bpp_id`,
      `${at}.counterparty_id (${s.counterparty_id}) must be context.bap_id or context.bpp_id`
    );
  }
  if (s.settlement_ref_no !== undefined) {
    bad(result, !isText(s.settlement_ref_no), `${at}.settlement_ref_no must be a non-empty string when sent`);
  }
  checkRemarks(s, at, result);
  checkMoneyFields(s, at, currency, result);
  checkAdjustments(s, at, currency, result);
}

/** Order id and quote rules (currency consistency for settlements is checked per settlement). */
function checkOrderBasics(order: Obj, at: string, result: TestResult) {
  bad(result, order.id !== undefined && !isText(order.id), `${at}.id must be a non-empty string`);
  checkQuote(order, at, result);
}

function checkSettlementsPresent(order: Obj, at: string, result: TestResult) {
  const list = order.settlements;
  ok(
    result,
    Array.isArray(list) && list.length > 0,
    `${at}.settlements has at least one settlement`,
    `${at}.settlements must be a non-empty array`
  );
}

// ---------------------------------------------------------------------------------------------
// recon payload
// ---------------------------------------------------------------------------------------------

export function validateReconPayload(payload: any, result: TestResult) {
  const ctx = payload?.context;
  checkContext(ctx, "recon", result);
  bad(result, hasError(payload?.error), "recon must not carry an error object");

  const orders = ordersOf(payload?.message);
  ok(result, orders.length > 0, "recon carries at least one order", "message.orders must be a non-empty array");

  for (const [oi, order] of orders.entries()) {
    const at = `orders[${oi}]`;
    checkOrderBasics(order, at, result);
    bad(result, "recon_accord" in order, `${at}.recon_accord must not be sent in recon (on_recon only)`);
    checkSettlementsPresent(order, at, result);

    const currency = order?.quote?.price?.currency;
    for (const [i, s] of asList(order.settlements).entries()) {
      const st = `${at}.settlements[${i}]`;
      checkSettlementCommon(s, st, ctx, currency, result);
      if (!isObj(s)) continue;

      const sent = statusFieldsOf(s);
      ok(
        result,
        sent.length === 1,
        `${st} carries exactly one of collector_status / receiver_status`,
        `${st} must carry exactly one of collector_status / receiver_status in recon`
      );
      bad(result, "due_date" in s, `${st}.due_date must not be sent in recon (on_recon only)`);
      bad(result, hasDiffValue(s), `${st} must not carry diff_value in recon (on_recon only)`);
    }
  }
}

// ---------------------------------------------------------------------------------------------
// on_recon payload
// ---------------------------------------------------------------------------------------------

export function validateOnReconPayload(payload: any, result: TestResult) {
  const ctx = payload?.context;
  checkContext(ctx, "on_recon", result);

  if (hasError(payload?.error)) {
    const err = payload.error;
    ok(result, isText(err.message), "error.message is present", "error.message is required in an error on_recon");
    if (isText(String(err.code ?? ""))) {
      ok(result, ERROR_CODES.includes(String(err.code)), `error.code ${err.code} is a defined RSF error code`, `error.code ${err.code} is not a defined RSF error code`);
    }
    bad(result, ordersOf(payload?.message).length > 0, "an error on_recon must not carry orders in message");
    return;
  }

  const orders = ordersOf(payload?.message);
  ok(result, orders.length > 0, "on_recon carries at least one order", "message.orders must be a non-empty array when no error is sent");

  for (const [oi, order] of orders.entries()) {
    const at = `orders[${oi}]`;
    checkOrderBasics(order, at, result);
    checkSettlementsPresent(order, at, result);
    const accord = order.recon_accord;
    bad(result, accord !== undefined && typeof accord !== "boolean", `${at}.recon_accord must be a boolean`);

    const currency = order?.quote?.price?.currency;
    let unsettled = 0;
    let anyDiff = false;
    for (const [i, s] of asList(order.settlements).entries()) {
      const st = `${at}.settlements[${i}]`;
      checkSettlementCommon(s, st, ctx, currency, result);
      if (!isObj(s)) continue;

      const sent = statusFieldsOf(s);
      ok(
        result,
        sent.length === 2,
        `${st} carries both collector_status and receiver_status`,
        `${st} must carry both collector_status and receiver_status in on_recon`
      );

      const settled = isSettled(s);
      const diff = hasDiffValue(s);
      if (!settled) unsettled++;
      if (diff) anyDiff = true;

      if (diff && settled) result.failed.push(`${st} must not carry diff_value for a SETTLED settlement`);
      if (diff && accord === true) result.failed.push(`${st} must not carry diff_value when recon_accord is true`);

      if ("due_date" in s) {
        const dueOk = validDate(s.due_date);
        bad(result, !dueOk, `${st}.due_date must be a valid calendar date (YYYY-MM-DD)`);
        bad(result, settled, `${st}.due_date must not be sent for a SETTLED settlement`);
        bad(result, accord === false, `${st}.due_date must not be sent when recon_accord is false`);
        if (dueOk) {
          const ts = Date.parse(ctx?.timestamp);
          if (!Number.isNaN(ts)) {
            bad(result, s.due_date < new Date(ts).toISOString().slice(0, 10), `${st}.due_date (${s.due_date}) must not be earlier than the date of context.timestamp`);
          }
        }
      } else if (accord === true && !settled) {
        result.failed.push(`${st}.due_date is required for a pending settlement when recon_accord is true (settlement in the next cycle)`);
      }
    }

    if (accord === false && unsettled > 0) {
      ok(
        result,
        anyDiff,
        `${at} reports diff_value for the disagreement (recon_accord false)`,
        `${at}.recon_accord is false, so at least one unsettled settlement must carry diff_value`
      );
    }
  }
}

// ---------------------------------------------------------------------------------------------
// Cross-call checks
// ---------------------------------------------------------------------------------------------

/** Parties and routing of the call must be the same as the earlier call of the transaction. */
function checkSameParties(ctx: any, source: any, label: string, result: TestResult) {
  for (const key of ["bap_id", "bap_uri", "bpp_id", "bpp_uri", "domain", "version"]) {
    if (source?.[key] === undefined) continue;
    bad(result, ctx?.[key] !== source[key], `context.${key} does not match the ${label}`);
  }
}

/** Order id, status, quote price, settlement ids, counterparty_id and payment_id must match the earlier call. */
function checkOrderAndSettlementIdentity(order: any, source: any, label: string, result: TestResult) {
  ok(result, order?.id === source?.id, `Order ID matches the order in ${label}`, `Order ID does not match the order in ${label}`);
  bad(result, order?.status !== source?.status, `Order status does not match the order in ${label}`);
  if (source?.quote?.price) {
    bad(result, order?.quote?.price?.value !== source.quote.price.value, `quote.price.value does not match the order in ${label}`);
    bad(result, order?.quote?.price?.currency !== source.quote.price.currency, `quote.price.currency does not match the order in ${label}`);
  }

  for (const [i, s] of asList(order?.settlements).entries()) {
    const src = findSettlement(source, s?.id);
    if (!src) {
      result.failed.push(`settlements[${i}].id ${s?.id} was not present in ${label}`);
      continue;
    }
    bad(result, s?.counterparty_id !== src.counterparty_id, `settlements[${i}].counterparty_id does not match ${label}`);
    bad(result, s?.payment_id !== src.payment_id, `settlements[${i}].payment_id does not match ${label}`);
    const updated = Date.parse(s?.updated_at);
    const before = Date.parse(src.updated_at);
    if (!Number.isNaN(updated) && !Number.isNaN(before)) {
      bad(result, updated < before, `settlements[${i}].updated_at must not be earlier than the one in ${label}`);
    }
  }
  for (const src of asList(source?.settlements)) {
    bad(result, !findSettlement(order, src?.id), `settlement ${src?.id} from ${label} is missing`);
  }
}

/** Values equal the earlier call and there is no diff_value (the agreed state). */
function checkValuesEqualSource(s: any, src: any, i: number, label: string, result: TestResult) {
  for (const key of MONEY_FIELDS) {
    if (s?.[key]?.value !== src?.[key]?.value) {
      result.failed.push(`settlements[${i}].${key}.value does not match the value in ${label}`);
    }
  }
  if (asList(s?.adjustment_amount).length !== asList(src?.adjustment_amount).length) {
    result.failed.push(`settlements[${i}].adjustment_amount does not match ${label}`);
    return;
  }
  for (const [j, a] of asList(s?.adjustment_amount).entries()) {
    if (a?.value !== matchAdjustment(src, a, j)?.value) {
      result.failed.push(`settlements[${i}].adjustment_amount[${j}].value does not match the value in ${label}`);
    }
  }
}

/** diff_value is the absolute difference from the value in the recon; a changed value must report it. */
function checkDiffAgainstSource(s: any, src: any, i: number, result: TestResult) {
  const check = (at: string, sent: any, diff: any, base: any) => {
    const expected = round2(Math.abs(Number(sent) - Number(base ?? 0)));
    if (diff === undefined) {
      if (base !== undefined && expected !== 0) result.failed.push(`${at}.diff_value is required: the value (${sent}) differs from the recon value (${base})`);
      return;
    }
    if (round2(Number(diff)) !== expected) {
      result.failed.push(`${at}.diff_value (${diff}) does not match the difference from the recon value (${fmt(expected)})`);
    }
  };
  for (const key of MONEY_FIELDS) {
    if (s?.[key] === undefined) {
      if (src?.[key] !== undefined) result.failed.push(`settlements[${i}].${key} from the recon is missing`);
      continue;
    }
    check(`settlements[${i}].${key}`, s[key].value, s[key].diff_value, src?.[key]?.value);
  }
  for (const [j, a] of asList(s?.adjustment_amount).entries()) {
    check(`settlements[${i}].adjustment_amount[${j}]`, a?.value, a?.diff_value, matchAdjustment(src, a, j)?.value);
  }
}

/**
 * on_recon vs the recon it answers.
 * - message_id echoes the recon; timestamp is later; parties and routing are unchanged.
 * - recon_accord false: diff_value (money fields and adjustment_amount) is the difference from the recon value;
 *   a SETTLED settlement is unchanged and carries no diff_value.
 * - recon_accord true: values equal the recon values, no diff_value, and the status the recon sent is unchanged.
 */
export function validateOnReconAgainstRecon(payload: any, reconData: any, result: TestResult) {
  const ctx = payload?.context;
  const source = firstOrder(reconData?.orders);
  if (!source) {
    result.failed.push("recon of this transaction was not found; on_recon cannot be cross-checked");
    return;
  }

  ok(result, ctx?.message_id === reconData?.message_id, "context.message_id matches the recon it responds to", "context.message_id does not match the recon it responds to");
  checkTimestampAfter(ctx, reconData, "recon it responds to", result);
  checkSameParties(ctx, reconData, "recon it responds to", result);

  // An error response carries no order to compare
  if (hasError(payload?.error)) return;

  const order = firstOrder(payload?.message?.orders);
  if (!order) return;
  checkOrderAndSettlementIdentity(order, source, "recon", result);

  const accord = order?.recon_accord;
  for (const [i, s] of asList(order?.settlements).entries()) {
    const src = findSettlement(source, s?.id);
    if (!src) continue;

    // The status the sender reported in recon is the sender's own; the receiver agrees to it when accord is true
    if (accord === true) {
      for (const key of statusFieldsOf(src)) {
        bad(result, s?.[key] !== src[key], `settlements[${i}].${key} (${s?.[key]}) must equal the ${key} sent in recon (${src[key]}) when recon_accord is true`);
      }
    }

    if (isSettled(s) || accord === true) {
      checkValuesEqualSource(s, src, i, "recon", result);
      continue;
    }
    if (accord === false) checkDiffAgainstSource(s, src, i, result);
  }
}

/**
 * A second recon agrees to the counterparty values, so it must repeat the on_recon values
 * (without diff_value) for the same order and settlements, with a fresh message_id, and use the same
 * status field as the first recon.
 */
export function validateReconAgainstOnRecon(payload: any, onReconData: any, prevReconData: any, result: TestResult) {
  const ctx = payload?.context;
  const source = firstOrder(onReconData?.orders);
  if (!source) return;

  checkTimestampAfter(ctx, onReconData, "on_recon it follows", result);
  checkSameParties(ctx, onReconData, "on_recon it follows", result);
  ok(result, ctx?.message_id !== onReconData?.message_id, "context.message_id is new (differs from the on_recon it follows)", "context.message_id must be a new message_id, not the one of the on_recon it follows");
  if (prevReconData?.message_id !== undefined) {
    bad(result, ctx?.message_id === prevReconData.message_id, "context.message_id must differ from the first recon's message_id");
  }

  const order = firstOrder(payload?.message?.orders);
  if (!order) return;
  checkOrderAndSettlementIdentity(order, source, "on_recon", result);
  const firstRecon = firstOrder(prevReconData?.orders);

  for (const [i, s] of asList(order?.settlements).entries()) {
    const src = findSettlement(source, s?.id);
    if (!src) continue;
    bad(result, hasDiffValue(s), `settlements[${i}] must not carry diff_value in a recon that agrees to the on_recon values`);
    checkValuesEqualSource(s, src, i, "on_recon", result);

    // The status field and its value follow the on_recon; the same field as the first recon is kept
    for (const key of statusFieldsOf(s)) {
      bad(result, s[key] !== src[key], `settlements[${i}].${key} (${s[key]}) does not match the ${key} in on_recon (${src[key]})`);
    }
    const first = findSettlement(firstRecon, s?.id);
    if (first) {
      const used = statusFieldsOf(first);
      const now = statusFieldsOf(s);
      bad(result, used.length > 0 && now.some((k) => !used.includes(k)), `settlements[${i}] must use the same status field as the first recon (${used.join(", ")})`);
    }
  }
}
