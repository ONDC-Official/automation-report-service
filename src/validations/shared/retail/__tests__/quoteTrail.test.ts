import { expectedQuoteTrailValue, isReturnRequestCancellation } from "../quoteTrail";
import { checkProviderCredsConsistency } from "../credsValidation";

const breakup = [
  {
    "@ondc/org/item_id": "I1",
    "@ondc/org/title_type": "item",
    price: { value: "600.00" },
    item: { price: { value: "200.00" } },
  },
  { "@ondc/org/item_id": "I1", "@ondc/org/title_type": "tax", price: { value: "30.00" } },
];
const items = (count: number) => ({ items: [{ id: "I1", fulfillment_id: "C1", quantity: { count } }] });

describe("expectedQuoteTrailValue", () => {
  it("expects only the cancelled units of a partial cancellation", () => {
    expect(expectedQuoteTrailValue(items(1), "C1", "I1", breakup)).toBe(200);
  });
  it("expects the line total when every unit is cancelled", () => {
    expect(expectedQuoteTrailValue(items(3), "C1", "I1", breakup)).toBe(600);
  });
  it("falls back to the line total when the cancelled units are not listed", () => {
    expect(expectedQuoteTrailValue({ items: [] }, "C1", "I1", breakup)).toBe(600);
  });
  it("has no expectation for an item that was not quoted", () => {
    expect(expectedQuoteTrailValue(items(1), "C1", "I9", breakup)).toBeUndefined();
  });
});

describe("isReturnRequestCancellation", () => {
  const order = (type: string) => ({
    fulfillments: [
      { id: "R1", type, tags: [{ code: "cancel_request", list: [{ code: "id", value: "CR1" }] }] },
      { id: "CR1", type: "Cancel" },
    ],
  });
  it("recognises a cancelled return request", () => {
    expect(isReturnRequestCancellation(order("Return"), "CR1")).toBe(true);
  });
  it("does not exempt an ordinary order cancellation", () => {
    expect(isReturnRequestCancellation(order("Delivery"), "CR1")).toBe(false);
    expect(isReturnRequestCancellation(order("Return"), "C1")).toBe(false);
  });
});

describe("checkProviderCredsConsistency", () => {
  const cred = { id: "gi-1", descriptor: { code: "Social Sector", short_desc: "GI" } };
  const onSearch = { providers: [{ id: "P1", creds: [{ ...cred, url: "https://x", tags: [] }] }] };
  const run = (creds: any) => {
    const r: any = { passed: [], failed: [], response: {} };
    checkProviderCredsConsistency({ provider: { id: "P1", creds } }, onSearch, "Seller_Cred_Flow", "on_confirm", r);
    return r;
  };
  it("accepts creds without the display metadata", () => {
    expect(run([cred]).failed).toEqual([]);
  });
  it("still rejects a different id, a missing short_desc, or no creds", () => {
    expect(run([{ ...cred, id: "gi-2" }]).failed).toHaveLength(1);
    expect(run([{ id: "gi-1", descriptor: { code: "Social Sector", type: "GI" } }]).failed).toHaveLength(1);
    expect(run([]).failed).toHaveLength(1);
  });
});
