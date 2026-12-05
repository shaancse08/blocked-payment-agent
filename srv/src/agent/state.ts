import { Annotation } from "@langchain/langgraph";

// =============================================================================
// 1. Domain & Enum Types (aligned with db/types.cds & db/data-model.cds)
// =============================================================================

export type RiskLevel = "LOW" | "MEDIUM" | "HIGH";
export type AgentRecommendation = "APPROVE" | "REJECT";
export type InvoiceStatus = "BLOCKED" | "PENDING_APPROVAL" | "RELEASED" | "REJECTED";
export type QualityStatus = "PASSED" | "IN_INSPECTION" | "FAILED";
export type SupplierStatus = "ACTIVE" | "BLOCKED" | "UNDER_REVIEW";

// =============================================================================
// 2. Fetched SAP Document Context Interfaces
// =============================================================================

export interface SupplierBankDetailContext {
  bankCountry?: string | null;
  bankName: string;
  iban: string;
  swiftCode?: string | null;
  isPrimary: boolean;
  lastChangedOn?: string | null;
}

export interface SupplierContext {
  ID: string;
  companyCode: string;
  supplierId: string;
  name: string;
  status: SupplierStatus;
  paymentBlock: boolean;
  paymentTerms?: string | null;
  taxId?: string | null;
  taxIdValid: boolean;
  bankDetails: SupplierBankDetailContext[];
}

export interface PurchaseOrderItemContext {
  itemNo: string;
  material: string;
  description?: string | null;
  quantity: number;
  uom?: string | null;
  unitPrice: number;
  netAmount: number;
}

export interface PurchaseOrderContext {
  ID: string;
  poNumber: string;
  companyCode: string;
  orderDate: string;
  expectedDeliveryDate?: string | null;
  currency: string;
  totalAmount: number;
  buyerName?: string | null;
  items: PurchaseOrderItemContext[];
}

export interface GoodsReceiptItemContext {
  itemNo: string;
  poItemNo: string;
  material: string;
  description?: string | null;
  quantity: number;
  uom?: string | null;
}

export interface GoodsReceiptContext {
  ID: string;
  grNumber: string;
  companyCode: string;
  postingDate: string;
  warehouseLocation?: string | null;
  qualityStatus: QualityStatus;
  items: GoodsReceiptItemContext[];
}

export interface InvoiceItemContext {
  itemNo: string;
  poItemNo: string;
  material: string;
  description?: string | null;
  quantity: number;
  uom?: string | null;
  unitPrice: number;
  netAmount: number;
}

export interface InvoiceContext {
  ID: string;
  invoiceNumber: string;
  fiscalYear: string;
  companyCode: string;
  supplier_ID: string;
  purchaseOrder_ID: string;
  invoiceDate: string;
  dueDate: string;
  cashDiscountDate?: string | null;
  currency: string;
  taxAmount: number;
  freightAmount: number;
  totalAmount: number;
  paymentBlock: boolean;
  blockReason: string;
  status: InvoiceStatus;
  items: InvoiceItemContext[];
}

export interface ToleranceContext {
  companyCode: string;
  maxPriceVariancePct: number;
  maxPriceVarianceAmount: number;
  maxQtyVariancePct: number;
  bankChangeCooldownDays: number;
}

// =============================================================================
// 3. Deterministic 3-Way Match & Variance Types
// =============================================================================

export interface LineComparison {
  poItemNo: string;
  material: string;
  description?: string | null;
  poQty: number;
  grQty: number;
  irQty: number;
  qtyDiff: number;          // irQty - grQty
  poUnitPrice: number;
  irUnitPrice: number;
  poNetAmount: number;
  irNetAmount: number;
  priceDiffAmount: number;  // irNetAmount - poNetAmount
  priceDiffPct: number;     // % difference vs PO
  withinTolerance: boolean;
  notes: string[];
}

export interface VarianceSummary {
  priceDiffAmount: number;
  priceDiffPct: number;
  qtyDiff: number;
  hasSupplierIssue: boolean;
  isRealDifference: boolean;
}

/** Payload passed when resuming the HITL interrupt via Command({ resume }) */
export interface HumanDecisionPayload {
  approved: boolean;
  decidedBy: string;
  comment?: string;
}

// =============================================================================
// 4. LangGraph State Definition (Annotation.Root)
// =============================================================================

export const BlockedPaymentState = Annotation.Root({
  // --- Stage 0: Input & Security Context ---
  invoiceId: Annotation<string>(),
  companyCode: Annotation<string>({
    reducer: (_, next) => next,
    default: () => "",
  }),
  requestedBy: Annotation<string>({
    reducer: (_, next) => next,
    default: () => "anonymous",
  }),
  threadId: Annotation<string>({
    reducer: (_, next) => next,
    default: () => "",
  }),

  // --- Stage 1: Fetched SAP Documents (fetchContextNode) ---
  invoice: Annotation<InvoiceContext | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  supplier: Annotation<SupplierContext | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  purchaseOrder: Annotation<PurchaseOrderContext | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  goodsReceipts: Annotation<GoodsReceiptContext[]>({
    reducer: (_, next) => next,
    default: () => [],
  }),
  tolerance: Annotation<ToleranceContext | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),

  // --- Stage 2: Deterministic 3-Way Match & Risk Checks (verifyMatchNode) ---
  lineComparisons: Annotation<LineComparison[]>({
    reducer: (_, next) => next,
    default: () => [],
  }),
  supplierIssues: Annotation<string[]>({
    reducer: (_, next) => next,
    default: () => [],
  }),
  qualityIssues: Annotation<string[]>({
    reducer: (_, next) => next,
    default: () => [],
  }),
  varianceSummary: Annotation<VarianceSummary>({
    reducer: (_, next) => next,
    default: () => ({
      priceDiffAmount: 0,
      priceDiffPct: 0,
      qtyDiff: 0,
      hasSupplierIssue: false,
      isRealDifference: false,
    }),
  }),

  // --- Stage 3: AI Reasoning & Diagnosis (aiAnalyzeNode) ---
  riskLevel: Annotation<RiskLevel>({
    reducer: (_, next) => next,
    default: () => "LOW",
  }),
  recommendation: Annotation<AgentRecommendation>({
    reducer: (_, next) => next,
    default: () => "REJECT",
  }),
  aiSummary: Annotation<string>({
    reducer: (_, next) => next,
    default: () => "",
  }),

  // --- Stage 4: HITL Decision & Final Outcome (humanApprovalNode / finalizeDecisionNode) ---
  humanApproved: Annotation<boolean | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  decidedBy: Annotation<string | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  decisionComment: Annotation<string | null>({
    reducer: (_, next) => next,
    default: () => null,
  }),
  outcomeStatus: Annotation<InvoiceStatus>({
    reducer: (_, next) => next,
    default: () => "BLOCKED",
  }),

  // --- Append-only Execution Trace across all nodes ---
  executionLog: Annotation<string[]>({
    reducer: (prev, next) => prev.concat(next),
    default: () => [],
  }),
});

export type BlockedPaymentGraphState = typeof BlockedPaymentState.State;
export type BlockedPaymentStateUpdate = typeof BlockedPaymentState.Update;
