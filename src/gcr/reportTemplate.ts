import { GcrCaseResult, GcrEvaluation, GcrRole } from "./types";

const esc = (value: unknown) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

/** A case's result as the flow report shows a flow's: its label and badge class. */
const STATUS = {
  PASS: { label: "Passed", badge: "valid" },
  FAIL: { label: "Failed", badge: "invalid" },
  NOT_RUN: { label: "Not run", badge: "not-run" },
} as const;

const checkItem = ({ passed, name, detail }: GcrCaseResult["checks"][number]) => `
              <li class="result-item ${passed ? "passed" : "failed"}">
                <span class="icon ${passed ? "pass" : "fail"}">${passed ? "✔" : "✘"}</span>
                <span>${esc(name)}${detail ? `<br><small>${esc(detail)}</small>` : ""}</span>
              </li>`;

const caseCard = (c: GcrCaseResult, index: number) => {
  const id = `gcr-${index}`;
  const { label, badge } = STATUS[c.status];
  return `
        <div class="flow-card">
          <div class="flow-header" onclick="toggleAccordion('${id}')">
            <div class="flow-header-left">
              <span class="arrow-icon" id="arrow-${id}">▼</span>
              <div class="flow-id">
                ${esc(c.caseId)}: ${esc(c.title)}
                ${c.transactionId ? `<span class="txn-id">(Txn ID: ${esc(c.transactionId)})</span>` : ""}
              </div>
            </div>
            <div class="flow-header-right">
              <div class="validity ${badge}">${label}</div>
            </div>
          </div>
          <div class="flow-content" id="${id}">
            <div class="section">
              <div class="section-title">Checks</div>
              ${c.checks.length ? `<ul class="result-list">${c.checks.map(checkItem).join("")}</ul>` : "<p>This case was not run.</p>"}
            </div>
          </div>
        </div>`;
};

const section = (body: string) => `
      <style>
        .gcr-heading { margin-top: 45px; }
        .validity.not-run { background-color: #6c757d; }
      </style>
      <h1 class="gcr-heading">GCR Compliance</h1>
      ${body}`;

/** The GCR part of the flow report, in the flow report's own markup and styles. */
export const gcrReportSection = (role: GcrRole, evaluation: GcrEvaluation): string => {
  const { cases, verdict, npSubscriberId } = evaluation;
  const count = (status: GcrCaseResult["status"]) => cases.filter((c) => c.status === status).length;
  const compliant = verdict === "COMPLIANT";
  return section(`
      <div class="flow-card">
        <div class="section">
          <div class="flow-header-left">
            <div class="flow-id">GCR Summary</div>
            <div class="validity ${compliant ? "valid" : "invalid"}">${compliant ? "GCR compliant" : "Not GCR compliant"}</div>
          </div>
          <p>${count("PASS")} passed, ${count("FAIL")} failed, ${count("NOT_RUN")} not run, of ${cases.length} cases for a ${role} app${npSubscriberId ? ` (${esc(npSubscriberId)})` : ""}.</p>
          <p><small>The workbench acted as the Global Cache Repository (GCR). A pass does not show registration with, or ingestion by, ONDC's GCR.</small></p>
        </div>
      </div>
      ${cases.map(caseCard).join("")}`);
};

/**
 * Shown instead when the cases could not be evaluated: the rest of the report still stands.
 * `unreadCases` are the cases whose payloads could not be read, when that is the reason.
 */
export const gcrReportError = (unreadCases: string[] = []) =>
  section(`
      <div class="flow-card">
        <p>The GCR cases could not be evaluated. Generate the report again.</p>
        ${unreadCases.length ? `<p>The recorded calls of ${esc(unreadCases.join(", "))} could not be read. If this message stays, run ${unreadCases.length === 1 ? "that case" : "those cases"} again.</p>` : ""}
      </div>`);
