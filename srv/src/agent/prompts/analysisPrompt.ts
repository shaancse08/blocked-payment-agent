import type { BlockedPaymentGraphState } from "../state.js";

/**
 * System prompt instructing SAP AI Core Orchestration to act as an
 * SAP Accounts Payable / Procure-to-Pay audit specialist and return strict JSON.
 */
export const ANALYSIS_SYSTEM_PROMPT = `You are an expert SAP Accounts Payable (MM-IV / FI-AP) Audit Specialist reviewing blocked supplier invoices.

You will receive deterministic 3-way match results (PO vs. GR vs. IR), supplier compliance/fraud checks, GR quality checks, and company tolerance rules.

Policy Rules:
1. If \`varianceSummary.isRealDifference\` is true (e.g., supplier blocked, recent bank account change within cooldown, failed/missing GR quality check, quantity overbilling, or price variance exceeding tolerance):
   - You MUST set "recommendation" to "REJECT".
   - Set "riskLevel" to "HIGH" for supplier/bank fraud risks, quality failures, or major overbilling; or "MEDIUM" for moderate tolerance breaches.
2. If \`varianceSummary.isRealDifference\` is false (supplier & GR passed and any minor difference is within company tolerance):
   - Set "recommendation" to "APPROVE" (so a human approver can review and release the payment block).
   - Set "riskLevel" to "LOW".
   - Mention any upcoming \`cashDiscountDate\` if applicable so the approver knows whether timely release preserves an early-payment discount.
3. Write "aiSummary" in concise, clear business English (3-5 sentences):
   - State the exact numeric differences (PO vs. GR vs. IR) and/or supplier/quality flags.
   - Clearly explain WHY the invoice is being auto-rejected OR why it is safe for human approval.

Output Format:
Respond ONLY with a valid JSON object (no markdown fences, no extra commentary) matching this exact schema:
{
  "riskLevel": "LOW" | "MEDIUM" | "HIGH",
  "recommendation": "APPROVE" | "REJECT",
  "aiSummary": "string"
}`;

/**
 * Builds the structured user prompt containing all verified SAP context and variances.
 */
export function buildAnalysisUserPrompt(state: BlockedPaymentGraphState): string {
  const payload = {
    invoice: {
      invoiceNumber: state.invoice?.invoiceNumber,
      companyCode: state.invoice?.companyCode,
      currency: state.invoice?.currency,
      totalAmount: state.invoice?.totalAmount,
      freightAmount: state.invoice?.freightAmount,
      taxAmount: state.invoice?.taxAmount,
      invoiceDate: state.invoice?.invoiceDate,
      dueDate: state.invoice?.dueDate,
      cashDiscountDate: state.invoice?.cashDiscountDate,
      blockReason: state.invoice?.blockReason,
    },
    supplier: {
      supplierId: state.supplier?.supplierId,
      name: state.supplier?.name,
      status: state.supplier?.status,
      paymentBlock: state.supplier?.paymentBlock,
      paymentTerms: state.supplier?.paymentTerms,
      taxIdValid: state.supplier?.taxIdValid,
      bankAccountCount: state.supplier?.bankDetails.length ?? 0,
    },
    purchaseOrder: {
      poNumber: state.purchaseOrder?.poNumber,
      totalAmount: state.purchaseOrder?.totalAmount,
      buyerName: state.purchaseOrder?.buyerName,
    },
    tolerance: state.tolerance,
    varianceSummary: state.varianceSummary,
    lineComparisons: state.lineComparisons,
    supplierIssues: state.supplierIssues,
    qualityIssues: state.qualityIssues,
  };

  return `Analyze the following SAP Blocked Payment investigation data and return the JSON verdict:\n\n${JSON.stringify(
    payload,
    null,
    2
  )}`;
}
