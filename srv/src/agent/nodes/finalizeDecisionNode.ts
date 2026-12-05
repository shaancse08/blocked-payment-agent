import cds from "@sap/cds";
import type {
  BlockedPaymentGraphState,
  BlockedPaymentStateUpdate,
  InvoiceStatus,
} from "../state.js";

/**
 * Node 5: finalizeDecisionNode
 *
 * Persists the final outcome into SAP CAP SQLite:
 *   - Human Approved (and no real difference): releases payment block (`RELEASED`).
 *   - Auto-Rejected by AI (real difference) or Human Declined: keeps payment
 *     blocked (`REJECTED`) and logs the complete explanation.
 *
 * Always writes/updates the `AgentInvestigations` audit record.
 */
export async function finalizeDecisionNode(
  state: BlockedPaymentGraphState
): Promise<BlockedPaymentStateUpdate> {
  const {
    invoice,
    varianceSummary,
    lineComparisons,
    riskLevel,
    recommendation,
    aiSummary,
    humanApproved,
    threadId,
  } = state;

  if (!invoice) {
    throw new Error("[finalizeDecisionNode] Missing invoice in state.");
  }

  const { SELECT, INSERT, UPDATE } = cds.ql;
  const { SupplierInvoices, AgentInvestigations } = cds.entities("sap.blockedpayment");
  const now = new Date().toISOString();

  // Defense-in-depth: only release if human explicitly approved AND no real difference exists
  const shouldRelease = humanApproved === true && !varianceSummary.isRealDifference;

  const outcomeStatus: InvoiceStatus = shouldRelease ? "RELEASED" : "REJECTED";
  const decidedBy = shouldRelease
    ? state.decidedBy || state.requestedBy || "unknown"
    : state.decidedBy || "AI_AGENT";
  const decisionComment = shouldRelease
    ? state.decisionComment || "Payment block released after human approval."
    : state.decisionComment ||
      "Automatically kept blocked/rejected by AI agent due to real variance or compliance/risk flag.";

  // 1. Update SupplierInvoices payment block & status
  if (shouldRelease) {
    await UPDATE.entity(SupplierInvoices)
      .set({
        paymentBlock: false,
        status: "RELEASED",
        releasedBy: decidedBy,
        releasedAt: now,
      })
      .where({ ID: invoice.ID, companyCode: invoice.companyCode });
  } else {
    await UPDATE.entity(SupplierInvoices)
      .set({
        paymentBlock: true,
        status: "REJECTED",
      })
      .where({ ID: invoice.ID, companyCode: invoice.companyCode });
  }

  // 2. Upsert AgentInvestigations audit record
  const existingInvestigation = await SELECT.one
    .from(AgentInvestigations)
    .where({ threadId });

  const auditPayload = {
    variance_priceDiffAmount: varianceSummary.priceDiffAmount,
    variance_priceDiffPct: varianceSummary.priceDiffPct,
    variance_qtyDiff: varianceSummary.qtyDiff,
    variance_hasSupplierIssue: varianceSummary.hasSupplierIssue,
    variance_isRealDifference: varianceSummary.isRealDifference,
    riskLevel,
    recommendation,
    aiSummary,
    lineComparisonJson: JSON.stringify(lineComparisons),
    outcomeStatus,
    decidedBy,
    decidedAt: now,
    decisionComment,
  };

  if (existingInvestigation) {
    await UPDATE.entity(AgentInvestigations)
      .set(auditPayload)
      .where({ ID: existingInvestigation.ID });
  } else {
    await INSERT.into(AgentInvestigations).entries({
      companyCode: invoice.companyCode,
      threadId,
      invoice_ID: invoice.ID,
      ...auditPayload,
    });
  }

  const outcomeText = shouldRelease
    ? `Payment block released (Status: RELEASED, Approved by: ${decidedBy}).`
    : `Payment kept blocked (Status: REJECTED, Decided by: ${decidedBy}).`;

  const logEntry = `Step 5 — Final Outcome: ${outcomeText}`;

  console.log(`[Node 5: finalizeDecisionNode] ${logEntry}`);

  return {
    outcomeStatus,
    decidedBy,
    decisionComment,
    executionLog: [logEntry],
  };
}
