import crypto from "node:crypto";
import cds, { type Request } from "@sap/cds";
import { Command } from "@langchain/langgraph";
import { blockedPaymentGraph } from "../agent/graph.js";
import type { HumanDecisionPayload } from "../agent/state.js";

/**
 * Extracts the list of authorized SAP Company Codes from the logged-in user's
 * xssec / XSUAA attributes (`req.user.attr.CompanyCode`).
 */
function getAuthorizedCompanyCodes(req: Request): string[] {
  const rawAttr = (req.user?.attr as Record<string, unknown> | undefined)?.CompanyCode;
  if (Array.isArray(rawAttr)) {
    return rawAttr.map(String);
  }
  if (typeof rawAttr === "string" && rawAttr.trim().length > 0) {
    return [rawAttr.trim()];
  }
  return [];
}

/**
 * Action Handler: `analyzeBlockedInvoice(invoiceId)`
 *
 * 1. Verifies the logged-in user's xssec `CompanyCode` authorizes access to the invoice.
 * 2. Starts a new LangGraph thread (`blockedPaymentGraph.invoke`).
 * 3. Returns either:
 *    - Auto-rejected result (`waitingForHuman: false`, `outcomeStatus: 'REJECTED'`)
 *    - HITL paused brief (`waitingForHuman: true`, `outcomeStatus: 'PENDING_APPROVAL'`, with `threadId`)
 */
export async function handleAnalyzeBlockedInvoice(req: Request) {
  const { invoiceId } = req.data as { invoiceId?: string };
  if (!invoiceId) {
    return req.reject(400, "Parameter 'invoiceId' is required.");
  }

  const allowedCompanyCodes = getAuthorizedCompanyCodes(req);
  if (allowedCompanyCodes.length === 0) {
    return req.reject(
      403,
      `User '${req.user.id}' has no CompanyCode attribute assigned in xssec.`
    );
  }

  const { SELECT } = cds.ql;
  const { SupplierInvoices } = cds.entities("sap.blockedpayment");

  // Fetch invoice to check existence, CompanyCode authorization, and paymentBlock state
  const invoice = await SELECT.one.from(SupplierInvoices).where({ ID: invoiceId });
  if (!invoice) {
    return req.reject(404, `Invoice '${invoiceId}' not found.`);
  }

  if (!allowedCompanyCodes.includes(invoice.companyCode)) {
    return req.reject(
      403,
      `Access denied: User '${req.user.id}' is not authorized for Company Code '${invoice.companyCode}'.`
    );
  }

  if (!invoice.paymentBlock) {
    return req.reject(
      400,
      `Invoice '${invoice.invoiceNumber}' is not blocked for payment (status: ${invoice.status}).`
    );
  }

  const threadId = crypto.randomUUID();
  const config = { configurable: { thread_id: threadId } };

  console.log(
    `\n==================== [analyzeBlockedInvoice] START ====================`
  );
  console.log(
    `User: ${req.user.id} | Authorized CCs: [${allowedCompanyCodes.join(", ")}] | Invoice: ${invoice.invoiceNumber} (CC ${invoice.companyCode}) | threadId: ${threadId}`
  );

  const result = await blockedPaymentGraph.invoke(
    {
      invoiceId,
      companyCode: invoice.companyCode,
      requestedBy: req.user.id,
      threadId,
    },
    config
  );

  // Check if LangGraph paused at humanApprovalNode (HITL interrupt)
  const snapshot = await blockedPaymentGraph.getState(config);
  const waitingForHuman = Array.isArray(snapshot.next) && snapshot.next.length > 0;

  console.log(
    `==================== [analyzeBlockedInvoice] ${
      waitingForHuman ? "PAUSED (HITL)" : "COMPLETED (" + result.outcomeStatus + ")"
    } ====================\n`
  );

  return {
    threadId,
    invoiceId: invoice.ID,
    invoiceNumber: invoice.invoiceNumber,
    companyCode: invoice.companyCode,
    outcomeStatus: waitingForHuman ? "PENDING_APPROVAL" : result.outcomeStatus,
    waitingForHuman,
    riskLevel: result.riskLevel,
    recommendation: result.recommendation,
    aiSummary: result.aiSummary,
    variance: result.varianceSummary,
    lineComparison: JSON.stringify(result.lineComparisons),
    executionLog: result.executionLog,
  };
}

/**
 * Action Handler: `approveBlockedInvoice(threadId, comment)`
 *
 * Secured HITL Resume Action (requires `APApprover` role + matching `CompanyCode`):
 * 1. Verifies the paused investigation exists and belongs to the user's `CompanyCode`.
 * 2. Verifies the LangGraph thread is actively paused waiting for human approval.
 * 3. Resumes LangGraph via `Command({ resume })` to release the payment block & log audit.
 */
export async function handleApproveBlockedInvoice(req: Request) {
  const { threadId, comment } = req.data as {
    threadId?: string;
    comment?: string;
  };

  if (!threadId) {
    return req.reject(400, "Parameter 'threadId' is required.");
  }

  const allowedCompanyCodes = getAuthorizedCompanyCodes(req);
  if (allowedCompanyCodes.length === 0) {
    return req.reject(
      403,
      `User '${req.user.id}' has no CompanyCode attribute assigned in xssec.`
    );
  }

  const { SELECT } = cds.ql;
  const { AgentInvestigations } = cds.entities("sap.blockedpayment");

  const investigation = await SELECT.one
    .from(AgentInvestigations)
    .where({ threadId });

  if (!investigation) {
    return req.reject(404, `No pending investigation found for threadId '${threadId}'.`);
  }

  if (!allowedCompanyCodes.includes(investigation.companyCode)) {
    return req.reject(
      403,
      `Access denied: User '${req.user.id}' is not authorized to approve Company Code '${investigation.companyCode}'.`
    );
  }

  if (investigation.outcomeStatus !== "PENDING_APPROVAL") {
    return req.reject(
      400,
      `Investigation '${threadId}' is not awaiting approval (current status: ${investigation.outcomeStatus}).`
    );
  }

  const config = { configurable: { thread_id: threadId } };
  const snapshot = await blockedPaymentGraph.getState(config);
  if (!snapshot || !Array.isArray(snapshot.next) || snapshot.next.length === 0) {
    return req.reject(
      400,
      `LangGraph thread '${threadId}' is no longer paused (server may have restarted or thread already completed).`
    );
  }

  const resumePayload: HumanDecisionPayload = {
    approved: true,
    decidedBy: req.user.id,
    comment: comment?.trim() || "Approved and released by authorized APApprover.",
  };

  console.log(
    `\n==================== [approveBlockedInvoice] RESUME HITL ====================`
  );
  console.log(
    `Approver: ${req.user.id} | Authorized CCs: [${allowedCompanyCodes.join(", ")}] | threadId: ${threadId}`
  );

  const result = await blockedPaymentGraph.invoke(
    new Command({ resume: resumePayload }),
    config
  );

  const paymentReleased = result.outcomeStatus === "RELEASED";

  console.log(
    `==================== [approveBlockedInvoice] DONE (status=${result.outcomeStatus}, released=${paymentReleased}) ====================\n`
  );

  return {
    threadId,
    invoiceId: result.invoice?.ID ?? investigation.invoice_ID,
    invoiceNumber: result.invoice?.invoiceNumber ?? "",
    companyCode: investigation.companyCode,
    outcomeStatus: result.outcomeStatus,
    paymentReleased,
    decidedBy: result.decidedBy ?? req.user.id,
    decisionComment: result.decisionComment ?? resumePayload.comment,
    executionLog: result.executionLog,
  };
}
