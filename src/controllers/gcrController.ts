import { Request, Response } from "express";
import logger from "@ondc/automation-logger";
import { apiResponse } from "../utils/responseHandler";
import { evaluateGcrSession } from "../gcr/evaluate";
import { generateGcrReport } from "../gcr/reportTemplate";

/**
 * POST /gcr/evaluate
 * Body: { sessionId, role, gcrSubscriberId, testBuyerId, pull?, cases[], report? }
 * Returns the evaluation as JSON; with `report` (the report's metadata) also its HTML.
 */
export async function evaluateGcrController(req: Request, res: Response): Promise<void> {
  const { sessionId, role, gcrSubscriberId, testBuyerId, pull, cases, report } = req.body ?? {};
  if (
    !sessionId ||
    (role !== "seller" && role !== "buyer") ||
    !gcrSubscriberId ||
    !testBuyerId ||
    !Array.isArray(cases)
  ) {
    apiResponse.badRequest(res, "sessionId, role, gcrSubscriberId, testBuyerId and cases are required");
    return;
  }
  try {
    const evaluation = await evaluateGcrSession({
      sessionId,
      role,
      gcrSubscriberId,
      testBuyerId,
      pull,
      cases,
    });
    res.json({
      ...evaluation,
      ...(report?.reportId ? { html: generateGcrReport(report, role, evaluation) } : {}),
    });
  } catch (error: any) {
    logger.error("GCR evaluation failed", { sessionId }, error);
    apiResponse.internalError(res, "Failed to evaluate the GCR session", error);
  }
}
