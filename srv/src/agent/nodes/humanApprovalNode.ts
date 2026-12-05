import cds from "@sap/cds";
import { interrupt } from "@langchain/langgraph";
import type {
  BlockedPaymentGraphState,
  BlockedPaymentStateUpdate,
  HumanDecisionPayload,
} from "../state.js";

/**
 * Node 4: humanApprovalNode (Human-in-the-Loop Gate)
 *
 * Reached ONLY when deterministic + AI checks conclude there is NO real/critical
 * difference (e.g., minor variance within tolerance, clean supplier & GR).
 *
 * 1. Marks the invoice as `PENDING_APPROVAL` and persists an initial
 *    `AgentInvestigations` row (idempotent across LangGraph interrupt replays).
 * 2. Calls `interrupt(reviewBrief)` to pause the workflow and surface all
 *    PO vs. GR vs. IR differences to the user.
 * 3. When an authorized user clicks the secured Approve action, LangGraph
 *    resumes here with `Command({ resume: { approved, decidedBy, comment } })`.
 */
export async function humanApprovalNode(
  state: BlockedPaymentGraphState
): Promise<BlockedPaymentStateUpdate> {
  const { invoice, supplier, varianceSummary, lineComparisons, riskLevel, recommendation, aiSummary, threadId } =
    state;

  if (!invoice || !supplier) {
    throw new Error("[humanApprovalNode] Missing invoice or supplier in state.");
  }

  const { SELECT, INSERT, UPDATE } = cds.ql;
  const { SupplierInvoices, AgentInvestigations } = cds.entities("sap.blockedpayment");

  // Idempotent DB update before interrupt() (LangGraph replays the node on resume)
  if (invoice.status === "BLOCKED") {
    await UPDATE.entity(SupplierInvoices)
      .set({ status: "PENDING_APPROVAL" })
      .where({ ID: invoice.ID, companyCode: invoice.companyCode });
  }

  const existingInvestigation = await SELECT.one
    .from(AgentInvestigations)
    .where({ threadId });

  if (!existingInvestigation) {
    await INSERT.into(AgentInvestigations).entries({
      companyCode: invoice.companyCode,
      threadId,
      invoice_ID: invoice.ID,
      variance_priceDiffAmount: varianceSummary.priceDiffAmount,
      variance_priceDiffPct: varianceSummary.priceDiffPct,
      variance_qtyDiff: varianceSummary.qtyDiff,
      variance_hasSupplierIssue: varianceSummary.hasSupplierIssue,
      variance_isRealDifference: varianceSummary.isRealDifference,
      riskLevel,
      recommendation,
      aiSummary,
      lineComparisonJson: JSON.stringify(lineComparisons),
      outcomeStatus: "PENDING_APPROVAL",
    });
  }

  // Build the structured decision brief surfaced to the user while paused
  const reviewBrief = {
    threadId,
    invoiceId: invoice.ID,
    invoiceNumber: invoice.invoiceNumber,
    companyCode: invoice.companyCode,
    currency: invoice.currency,
    totalAmount: invoice.totalAmount,
    dueDate: invoice.dueDate,
    cashDiscountDate: invoice.cashDiscountDate,
    supplierName: supplier.name,
    riskLevel,
    recommendation,
    aiSummary,
    varianceSummary,
    lineComparisons,
  };

  // ⏸️ Pause LangGraph execution and wait for human approval via Command({ resume })
  console.log(
    `[Node 4: humanApprovalNode] Pausing workflow at HITL interrupt() for Invoice ${invoice.invoiceNumber} (threadId=${threadId})...`
  );
  const decision = interrupt(reviewBrief) as HumanDecisionPayload;

  const approved = Boolean(decision?.approved);
  const decidedBy = decision?.decidedBy || state.requestedBy || "unknown";
  const decisionComment =
    decision?.comment ??
    (approved ? "Approved by authorized user." : "Declined by user.");

  const logEntry =
    `[humanApprovalNode] Resumed HITL for Invoice ${invoice.invoiceNumber}: ` +
    `approved=${approved}, decidedBy=${decidedBy}.`;

  console.log(`[Node 4: humanApprovalNode] ${logEntry}`);

  return {
    humanApproved: approved,
    decidedBy,
    decisionComment,
    executionLog: [logEntry],
  };
}
