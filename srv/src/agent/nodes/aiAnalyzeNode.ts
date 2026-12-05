import { z } from "zod";
import { getModel } from "../../model/modelConfig.js";
import { MODELS } from "../../../util/CONSTANTS.js";
import {
  ANALYSIS_SYSTEM_PROMPT,
  buildAnalysisUserPrompt,
} from "../prompts/analysisPrompt.js";
import type {
  AgentRecommendation,
  BlockedPaymentGraphState,
  BlockedPaymentStateUpdate,
  RiskLevel,
} from "../state.js";

/** Zod schema to strictly validate the JSON response from SAP AI Core Orchestration */
const AiAnalysisSchema = z.object({
  riskLevel: z.enum(["LOW", "MEDIUM", "HIGH"]),
  recommendation: z.enum(["APPROVE", "REJECT"]),
  aiSummary: z.string().min(1),
});

/** Strips accidental markdown code fences (```json ... ```) before JSON.parse */
function extractJsonString(raw: string): string {
  const trimmed = raw.trim();
  const fencedMatch = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return fencedMatch ? fencedMatch[1].trim() : trimmed;
}

/**
 * Node 3: aiAnalyzeNode
 *
 * Calls SAP AI Core Orchestration with the deterministic 3-way match & risk findings
 * to produce a structured risk rating, recommendation, and plain-English summary.
 *
 * Guardrail: If deterministic checks flagged `isRealDifference = true`,
 * the recommendation is hard-enforced to 'REJECT' so the LLM can never override policy.
 */
export async function aiAnalyzeNode(
  state: BlockedPaymentGraphState
): Promise<BlockedPaymentStateUpdate> {
  const { invoice, varianceSummary, supplierIssues, qualityIssues } = state;

  if (!invoice) {
    throw new Error("[aiAnalyzeNode] Missing invoice in state.");
  }

  const model = getModel(MODELS.GPT_4O_MINI, 0);
  console.log(
    `[Node 3: aiAnalyzeNode] Calling SAP AI Core (${MODELS.GPT_4O_MINI}) for Invoice ${invoice.invoiceNumber}...`
  );

  let riskLevel: RiskLevel;
  let recommendation: AgentRecommendation;
  let aiSummary: string;

  try {
    const response = await model.chatCompletion({
      messages: [
        { role: "system", content: ANALYSIS_SYSTEM_PROMPT },
        { role: "user", content: buildAnalysisUserPrompt(state) },
      ],
    });

    const rawContent = response.getContent() ?? "";
    const parsed = AiAnalysisSchema.parse(JSON.parse(extractJsonString(rawContent)));

    riskLevel = parsed.riskLevel;
    recommendation = parsed.recommendation;
    aiSummary = parsed.aiSummary;
  } catch (err) {
    // Resilient fallback if LLM returns malformed JSON or transient error
    const errMsg = err instanceof Error ? err.message : String(err);
    riskLevel = varianceSummary.isRealDifference ? "HIGH" : "LOW";
    recommendation = varianceSummary.isRealDifference ? "REJECT" : "APPROVE";
    aiSummary = varianceSummary.isRealDifference
      ? `Invoice ${invoice.invoiceNumber} failed automated verification (priceDiff=${varianceSummary.priceDiffAmount} ${invoice.currency}, qtyDiff=${varianceSummary.qtyDiff}, supplierIssues=${supplierIssues.length}, qualityIssues=${qualityIssues.length}). Payment remains blocked. (AI fallback: ${errMsg})`
      : `Invoice ${invoice.invoiceNumber} has only a minor variance within company tolerance (${varianceSummary.priceDiffAmount} ${invoice.currency} / ${varianceSummary.priceDiffPct}%) with clean supplier and GR checks. Ready for human approval. (AI fallback: ${errMsg})`;
  }

  // Hard policy guardrail: never allow LLM to recommend APPROVE on a real difference
  if (varianceSummary.isRealDifference && recommendation !== "REJECT") {
    recommendation = "REJECT";
    if (riskLevel === "LOW") riskLevel = "HIGH";
  }

  const logEntry =
    `[aiAnalyzeNode] SAP AI Core verdict for Invoice ${invoice.invoiceNumber}: ` +
    `riskLevel=${riskLevel}, recommendation=${recommendation}.`;

  console.log(`[Node 3: aiAnalyzeNode] ${logEntry}`);

  return {
    riskLevel,
    recommendation,
    aiSummary,
    executionLog: [logEntry],
  };
}
