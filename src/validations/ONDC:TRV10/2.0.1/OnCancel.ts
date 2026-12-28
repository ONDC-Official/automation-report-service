// TRV10 2.0.1 uses the 2.1.0 checks; put 2.0.1-only rules here.
import { TestResult, Payload } from "../../../types/payload";
import onCancel210 from "../2.1.0/OnCancel";

// The 2.0.1 contract sends on_cancel with only the START stop once the ride is cancelled.
const MISSING_END_STOP = /^Fulfillment \d+: must include at least one END stop$/;

export default async function on_cancel(
  element: Payload,
  sessionID: string,
  flowId: string,
  actionId: string
): Promise<TestResult> {
  const result = await onCancel210(element, sessionID, flowId, actionId);
  result.failed = result.failed.filter((message) => !MISSING_END_STOP.test(message));
  return result;
}
