/**
 * Amount a quote_trail "item" entry should carry for one Cancel/RTO fulfillment.
 *
 * /on_select quotes the line total (unit price x ordered count). A partial
 * cancellation deducts only the units moved to the Cancel/RTO fulfillment, so
 * comparing its quote_trail with the full line total is wrong: 1 of 3 units at
 * 200 is a deduction of 200, not 600. The units moved are the order.items[]
 * entries that point at the fulfillment. When they, or the unit price, aren't
 * available, the line total is the expected amount.
 *
 * Only title_type "item" lines count: tax/packing lines carry the same
 * @ondc/org/item_id with their own value (GitHub automation-framework#1610).
 */
export function expectedQuoteTrailValue(
  order: any,
  fulfillmentId: string | undefined,
  itemId: string,
  onSelectBreakup: any[] | undefined
): number | undefined {
  const line = (onSelectBreakup || []).find(
    (l: any) => l?.["@ondc/org/item_id"] === itemId && l?.["@ondc/org/title_type"] === "item"
  );
  if (line?.price?.value === undefined) return undefined;
  const lineTotal = Number(line.price.value);

  const unitPrice = Number(line?.item?.price?.value);
  const cancelledCount = (order?.items || [])
    .filter((it: any) => it?.id === itemId && it?.fulfillment_id === fulfillmentId)
    .reduce((sum: number, it: any) => sum + (Number(it?.quantity?.count) || 0), 0);
  if (!fulfillmentId || !cancelledCount || !(unitPrice > 0)) return lineTotal;

  return Number((unitPrice * cancelledCount).toFixed(2));
}

/**
 * True when a Cancel fulfillment only records the cancellation of a return
 * request: a Return fulfillment's cancel_request points at it by id. Nothing is
 * refunded then, and the contract asks for quote_trail only "as applicable".
 */
export function isReturnRequestCancellation(order: any, cancelFulfillmentId: string | undefined): boolean {
  if (!cancelFulfillmentId) return false;
  return (order?.fulfillments || []).some(
    (f: any) =>
      f?.type === "Return" &&
      (f?.tags || []).some(
        (t: any) =>
          t?.code === "cancel_request" &&
          (t?.list || []).some((e: any) => e?.code === "id" && e?.value === cancelFulfillmentId)
      )
  );
}
