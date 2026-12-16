import { TestResult, Payload } from "../../../types/payload";
import { saveFromElement } from "../../../utils/specLoader";
import { getActionData } from "../../../services/actionDataService";
import { runExternalSchemaAndL1Validation } from "../../shared/externalSchemaValidator";
import { validateReconPayload, validateReconAgainstOnRecon } from "../../shared/nts10ReconValidations";

export default async function recon(
  element: Payload,
  sessionID: string,
  flowId: string,
  actionId: string
): Promise<TestResult> {
  const testResults: TestResult = { response: {}, passed: [], failed: [] };

  const { jsonRequest, jsonResponse } = element;
  if (jsonResponse?.response) testResults.response = jsonResponse?.response;

  // L0 + L1 (schema and x-validations rules)
  await runExternalSchemaAndL1Validation(jsonRequest, testResults);

  // L2: payload rules L1 cannot express
  try {
    validateReconPayload(jsonRequest, testResults);
  } catch (e: any) {
    testResults.failed.push(`recon L2 payload checks errored: ${e?.message ?? e}`);
  }

  // L2: a second recon (after an on_recon) must agree with the on_recon values.
  // The saved "recon" is still the first recon here: this payload is saved only at the end.
  try {
    const txnId = jsonRequest?.context?.transaction_id as string | undefined;
    if (txnId) {
      const onReconData = await getActionData(sessionID, flowId, txnId, "on_recon");
      if (onReconData) {
        const prevReconData = await getActionData(sessionID, flowId, txnId, "recon");
        validateReconAgainstOnRecon(jsonRequest, onReconData, prevReconData, testResults);
      }
    }
  } catch (e: any) {
    testResults.failed.push(`recon L2 cross-call checks errored: ${e?.message ?? e}`);
  }

  if (testResults.passed.length < 1 && testResults.failed.length < 1) {
    testResults.passed.push("Validated recon");
  }

  await saveFromElement(element, sessionID, flowId, "jsonRequest");
  return testResults;
}
