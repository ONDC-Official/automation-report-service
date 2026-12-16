import { GcrCaseResult, GcrEvaluation, GcrReportMeta, GcrRole } from "./types";

const esc = (value: unknown) =>
  String(value ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");

const STATUS_LABEL = {
  PASS: "Passed",
  FAIL: "Failed",
  NOT_RUN: "Not run",
} as const;

const caseRows = (c: GcrCaseResult) => `
    <tr class="case">
      <td class="id">${esc(c.caseId)}</td>
      <td>${esc(c.title)}${c.mandatory ? "" : ' <span class="optional">optional</span>'}</td>
      <td><span class="status ${c.status}">${STATUS_LABEL[c.status]}</span></td>
      <td class="mono">${esc(c.transactionId ?? "-")}</td>
    </tr>
    <tr class="checks">
      <td></td>
      <td colspan="3">
        ${
          c.checks.length
            ? `<ul>${c.checks
                .map(
                  (check) =>
                    `<li class="${check.passed ? "ok" : "bad"}">${esc(check.name)}${
                      check.detail ? `<div class="detail">${esc(check.detail)}</div>` : ""
                    }</li>`
                )
                .join("")}</ul>`
            : `<span class="detail">The case was not run.</span>`
        }
      </td>
    </tr>`;

/** The stored compliance report: self-contained HTML, no scripts, no external assets. */
export const generateGcrReport = (
  meta: GcrReportMeta,
  role: GcrRole,
  evaluation: GcrEvaluation
): string => {
  const count = (status: GcrCaseResult["status"]) =>
    evaluation.cases.filter((c) => c.status === status).length;
  const compliant = evaluation.verdict === "COMPLIANT";
  const facts: [string, unknown][] = [
    ["Report ID", meta.reportId],
    ["Network participant", evaluation.npSubscriberId ?? "-"],
    ["Subscriber URL", meta.subscriberUrl],
    ["Role", role === "seller" ? "Seller app" : "Buyer app"],
    ["Domain", `${meta.domain} ${meta.version}`],
    ["Organisation", meta.orgId ?? "-"],
    ["Run by", meta.userId ?? "-"],
    ["Session", meta.sessionId],
    ["First call", evaluation.startedAt ?? "-"],
    ["Last call", evaluation.endedAt ?? "-"],
    ["Evaluated", evaluation.evaluatedAt],
    ["GCR test build", meta.buildVersion ?? "-"],
  ];

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>GCR compliance report ${esc(meta.reportId)}</title>
<style>
  body { font-family: -apple-system, "Segoe UI", Roboto, Arial, sans-serif; color: #1f2937; background: #f8fafc; margin: 0; padding: 24px; }
  main { max-width: 960px; margin: 0 auto; background: #fff; border: 1px solid #e5e7eb; border-radius: 8px; padding: 32px; }
  h1 { font-size: 22px; margin: 0 0 4px; }
  h2 { font-size: 16px; margin: 32px 0 12px; }
  .sub { color: #6b7280; margin: 0 0 24px; }
  .verdict { display: inline-block; padding: 8px 16px; border-radius: 6px; font-weight: 600; font-size: 18px; }
  .verdict.yes { background: #dcfce7; color: #166534; }
  .verdict.no { background: #fee2e2; color: #991b1b; }
  .counts { margin: 12px 0 0; color: #4b5563; }
  dl { display: grid; grid-template-columns: 180px 1fr; gap: 6px 16px; margin: 0; }
  dt { color: #6b7280; }
  dd { margin: 0; word-break: break-all; }
  table { width: 100%; border-collapse: collapse; }
  th { text-align: left; font-size: 12px; text-transform: uppercase; color: #6b7280; padding: 8px; border-bottom: 2px solid #e5e7eb; }
  td { padding: 8px; vertical-align: top; }
  tr.case td { border-top: 1px solid #e5e7eb; font-weight: 600; }
  td.id { white-space: nowrap; }
  .mono { font-family: ui-monospace, Menlo, Consolas, monospace; font-size: 12px; font-weight: 400; }
  .status { padding: 2px 8px; border-radius: 10px; font-size: 12px; }
  .status.PASS { background: #dcfce7; color: #166534; }
  .status.FAIL { background: #fee2e2; color: #991b1b; }
  .status.NOT_RUN { background: #f3f4f6; color: #4b5563; }
  .optional { font-weight: 400; color: #6b7280; font-size: 12px; }
  ul { margin: 0; padding: 0; list-style: none; font-size: 13px; }
  li { padding: 2px 0 2px 20px; position: relative; }
  li.ok::before { content: "\\2713"; color: #16a34a; position: absolute; left: 0; }
  li.bad::before { content: "\\2717"; color: #dc2626; position: absolute; left: 0; }
  li.bad { color: #991b1b; }
  .detail { color: #6b7280; font-size: 12px; }
  footer { margin-top: 32px; color: #6b7280; font-size: 12px; }
  @media print { body { background: #fff; padding: 0; } main { border: 0; } }
</style>
</head>
<body>
<main>
  <h1>GCR compliance report</h1>
  <p class="sub">ONDC workbench, acting as the Global Cache Repository (GCR)</p>
  <div class="verdict ${compliant ? "yes" : "no"}">${compliant ? "GCR compliant" : "Not GCR compliant"}</div>
  <p class="counts">${count("PASS")} passed, ${count("FAIL")} failed, ${count("NOT_RUN")} not run, of ${evaluation.cases.length} cases</p>

  <h2>Details</h2>
  <dl>${facts.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${esc(v)}</dd>`).join("")}</dl>

  <h2>Test cases</h2>
  <table>
    <thead><tr><th>Case</th><th>Title</th><th>Result</th><th>Transaction ID</th></tr></thead>
    <tbody>${evaluation.cases.map(caseRows).join("")}</tbody>
  </table>

  <footer>
    ${meta.verifyUrl ? `Verify this report at <span class="mono">${esc(meta.verifyUrl)}</span>.<br>` : ""}
    A pass shows the participant follows the GCR specification against the workbench's mock GCR.
    It does not show registration with, or ingestion by, ONDC's GCR.
  </footer>
</main>
</body>
</html>`;
};
