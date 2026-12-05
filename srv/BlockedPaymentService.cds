using {sap.blockedpayment as db} from '../db/data-model';
using {sap.blockedpayment.types as types} from '../db/types';

@path: '/BlockedPaySRV'
service BlockedPaymentService {
  // ===========================================================================
  // Exposed Entities (Authorization rules live in BlockedPaymentAuth.cds)
  // ===========================================================================
  entity Suppliers           as projection on db.Suppliers;
  entity PurchaseOrders      as projection on db.PurchaseOrders;
  entity GoodsReceipts       as projection on db.GoodsReceipts;
  entity SupplierInvoices    as projection on db.SupplierInvoices;
  entity ToleranceConfigs    as projection on db.ToleranceConfigs;
  entity AgentInvestigations as projection on db.AgentInvestigations;

  // ===========================================================================
  // Agent Action Return Types
  // ===========================================================================
  type AnalysisResult {
    threadId        : String;
    invoiceId       : UUID;
    invoiceNumber   : types.DocumentNumber;
    companyCode     : types.CompanyCode;
    outcomeStatus   : types.InvoiceStatus;
    waitingForHuman : Boolean;
    riskLevel       : types.RiskLevel;
    recommendation  : types.AgentRecommendation;
    aiSummary       : LargeString;
    variance        : types.VarianceSummary;
    lineComparison  : LargeString;
    executionLog    : array of String;
  }

  type ApprovalResult {
    threadId        : String;
    invoiceId       : UUID;
    invoiceNumber   : types.DocumentNumber;
    companyCode     : types.CompanyCode;
    outcomeStatus   : types.InvoiceStatus;
    paymentReleased : Boolean;
    decidedBy       : String;
    decisionComment : String;
    executionLog    : array of String;
  }

  // ===========================================================================
  // Agent & Utility Actions
  // ===========================================================================

  /** Triggers the LangGraph workflow on a blocked invoice (auto-rejects real diffs or pauses for HITL) */
  action analyzeBlockedInvoice(invoiceId: UUID) returns AnalysisResult;

  /** Secured HITL approval action: resumes the paused LangGraph thread and releases payment block */
  action approveBlockedInvoice(threadId: String, comment: String) returns ApprovalResult;

  /** Utility action to verify SAP AI Core Orchestration connectivity */
  action testModel() returns String;
}
