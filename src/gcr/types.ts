/**
 * GCR compliance evaluation.
 *
 * The workbench acts as the GCR (Global Cache Repository) and runs one flow per
 * test case against a network participant. This module reads what was recorded
 * for those flows and decides, case by case, whether the participant passed.
 */

export type GcrRole = "seller" | "buyer";

export interface GcrCaseInput {
  flowId: string;
  /** Number in the test-case sheet, e.g. "S1". */
  caseId: string;
  title: string;
  mandatory: boolean;
}

/** The on-demand pull request a seller app sent (S3), as the backend recorded it. */
export interface GcrPullEvidence {
  receivedAt?: string;
  subscriberId?: string;
  signatureValid: boolean;
  errors: string[];
  flowId?: string;
  transactionId?: string;
}

export interface GcrPayload {
  request: any;
  /** The sync response body the receiver gave. */
  response: any;
  headers: Record<string, string[]>;
  createdAt?: string;
}

export interface GcrStep {
  actionId: string;
  owner: "BAP" | "BPP";
  status: string;
  payloads: GcrPayload[];
}

/** The latest run of one case. */
export interface GcrRun {
  transactionId: string;
  steps: GcrStep[];
}

export interface GcrContext {
  role: GcrRole;
  /** The ID the workbench signs with: the GCR's ID for the test. */
  gcrSubscriberId: string;
  /** Stands for a buyer app in the buyer-specific seller cases. */
  testBuyerId: string;
  pull?: GcrPullEvidence | null;
  /** Every run of the session by flow ID; some cases compare against another case. */
  runs: Record<string, GcrRun>;
}

export interface GcrCheck {
  name: string;
  passed: boolean;
  detail?: string;
}

export type GcrCaseStatus = "PASS" | "FAIL" | "NOT_RUN";

export interface GcrCaseResult extends GcrCaseInput {
  status: GcrCaseStatus;
  transactionId?: string;
  checks: GcrCheck[];
  /** Names (with detail) of the checks that failed. */
  failed: string[];
}

export type GcrVerdict = "COMPLIANT" | "NOT_COMPLIANT";

export interface GcrEvaluation {
  verdict: GcrVerdict;
  evaluatedAt: string;
  /** The participant's subscriber ID, as seen in its calls. */
  npSubscriberId?: string;
  startedAt?: string;
  endedAt?: string;
  cases: GcrCaseResult[];
}

/** What the report page shows besides the results. */
export interface GcrReportMeta {
  reportId: string;
  subscriberUrl: string;
  domain: string;
  version: string;
  sessionId: string;
  orgId?: string;
  userId?: string;
  buildVersion?: string;
  verifyUrl?: string;
}
