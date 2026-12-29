import { TestResult } from "../../../types/payload";

// Values allowed for Solar Purchase Finance, from automation-specifications draft-FIS12-PF-2.3.0
// (config/validations/index.yaml, `enums`). The older PURCHASE_FINANCE_FLOWS checks do not know
// the installation and partial-disbursal states, so the solar flows are not listed there.
const FULFILLMENT_TYPES = ["ONLINE", "SEMI_ONLINE", "BASE_ORDER"];
const FULFILLMENT_STATES = [
  "INITIATED", "SANCTIONED", "DISBURSED", "PARTIALLY_DISBURSED", "PLACED", "CONSENT_REQUIRED",
  "DELIVERED", "INSTALLATION_PENDING", "INSTALLATION_CONFIRMED", "INSTALLATION_COMPLETED",
];
const PAYMENT_TYPES = ["ON_ORDER", "ON_FULFILLMENT", "POST_FULFILLMENT", "PRE_ORDER"];
const PAYMENT_STATUSES = ["NOT-PAID", "PAID", "DEFERRED", "DELAYED"];

/** Checks the order of a lender (BPP) callback: on_select, on_status, on_confirm, on_update. */
export function checkSolarOrder(action: string, order: any, result: TestResult): void {
  if (!order) return;
  const failuresBefore = result.failed.length;
  const checkValue = (label: string, value: any, allowed: string[]) => {
    if (value !== undefined && !allowed.includes(value)) {
      result.failed.push(`${action}: ${label} "${value}" is not valid. Allowed: ${allowed.join(", ")}`);
    }
  };

  if (!order.provider?.id) result.failed.push(`${action}: order.provider.id is missing`);

  (order.fulfillments || []).forEach((f: any, i: number) => {
    checkValue(`fulfillments[${i}].type`, f?.type, FULFILLMENT_TYPES);
    checkValue(`fulfillments[${i}].state`, f?.state?.descriptor?.code, FULFILLMENT_STATES);
  });
  (order.payments || []).forEach((p: any, i: number) => {
    checkValue(`payments[${i}].type`, p?.type, PAYMENT_TYPES);
    checkValue(`payments[${i}].status`, p?.status, PAYMENT_STATUSES);
  });
  (order.documents || []).forEach((d: any, i: number) => {
    if (!d?.url) result.failed.push(`${action}: documents[${i}].url is missing`);
  });

  if (result.failed.length === failuresBefore) {
    result.passed.push(`${action}: provider, fulfillment, payment and document values are valid`);
  }
}
