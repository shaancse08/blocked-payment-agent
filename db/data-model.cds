namespace sap.blockedpayment;

using {
  cuid,
  managed
} from '@sap/cds/common';

// Modular import of all reusable scalar, enum, structured types, and aspects
using { sap.blockedpayment.types as types } from './types';

// =============================================================================
// 1. Supplier Master (SAP LFA1 / LFB1 equivalent)
// =============================================================================

/**
 * Master data and compliance profile for a vendor within a specific Company Code.
 * Used by the agent to check vendor blocks, tax validity, and recent bank changes.
 */
entity Suppliers : cuid, managed, types.CompanyScoped {
  supplierId   : String(10) not null;
  name         : String(100) not null;
  status       : types.SupplierStatus not null default 'ACTIVE';
  paymentBlock : Boolean not null default false;  // Vendor-level payment block
  paymentTerms : String(20) default 'NET30';      // e.g., 'NET30', '2%10NET30'
  taxId        : String(30);
  taxIdValid   : Boolean not null default true;
  address      : types.Address;
  bankDetails  : Composition of many SupplierBankDetails
                   on bankDetails.parent = $self;
}

/**
 * Supplier bank accounts (SAP LFBK equivalent).
 * Composed under Suppliers so a vendor can maintain multiple bank accounts;
 * `lastChangedOn` is checked by the agent to detect recent bank-change fraud risk.
 */
entity SupplierBankDetails : cuid, managed {
  parent        : Association to Suppliers not null;
  bankCountry   : String(3);
  bankName      : String(80) not null;
  iban          : String(34) not null;
  swiftCode     : String(11);
  isPrimary     : Boolean not null default false;
  lastChangedOn : Date;
}

// =============================================================================
// 2. Purchase Orders - PO (SAP EKKO / EKPO equivalent)
// =============================================================================

/**
 * Purchase Order header: defines what was ordered and the agreed unit prices.
 */
entity PurchaseOrders : cuid, managed, types.CompanyScoped {
  poNumber             : types.DocumentNumber not null;
  supplier             : Association to Suppliers not null;
  orderDate            : Date not null;
  expectedDeliveryDate : Date;
  currency             : types.CurrencyCode not null;
  totalAmount          : types.Amount not null;
  buyerName            : String(80);
  items                : Composition of many PurchaseOrderItems
                           on items.parent = $self;
}

/**
 * Purchase Order line items with agreed quantities and unit prices.
 */
entity PurchaseOrderItems : cuid, types.PricedLineItemBase {
  parent : Association to PurchaseOrders not null;
}

// =============================================================================
// 3. Goods Receipts - GR (SAP MKPF / MSEG equivalent)
// =============================================================================

/**
 * Goods Receipt header: records what was physically received at the warehouse.
 * Supports multiple partial deliveries per Purchase Order (N:1 to PurchaseOrders).
 */
entity GoodsReceipts : cuid, managed, types.CompanyScoped {
  grNumber          : types.DocumentNumber not null;
  purchaseOrder     : Association to PurchaseOrders not null;
  postingDate       : Date not null;
  warehouseLocation : String(40);
  qualityStatus     : types.QualityStatus not null default 'PASSED';
  items             : Composition of many GoodsReceiptItems
                        on items.parent = $self;
}

/**
 * Goods Receipt line items linked back to the corresponding PO line item (`poItemNo`).
 */
entity GoodsReceiptItems : cuid, types.LineItemBase {
  parent   : Association to GoodsReceipts not null;
  poItemNo : types.ItemNumber not null;
}

// =============================================================================
// 4. Supplier Invoices - IR (SAP RBKP / RSEG equivalent)
// =============================================================================

/**
 * Supplier Invoice (Invoice Receipt) header: what the supplier is billing us for.
 * Tracks SAP payment block state, block reason, and release audit fields.
 */
entity SupplierInvoices : cuid, managed, types.CompanyScoped {
  invoiceNumber    : types.DocumentNumber not null;
  fiscalYear       : String(4) not null default '2026';
  supplier         : Association to Suppliers not null;
  purchaseOrder    : Association to PurchaseOrders not null;
  invoiceDate      : Date not null;
  dueDate          : Date not null;
  cashDiscountDate : Date;
  currency         : types.CurrencyCode not null;
  taxAmount        : types.Amount default 0.00;
  freightAmount    : types.Amount default 0.00;
  totalAmount      : types.Amount not null;
  paymentBlock     : Boolean not null default true;
  blockReason      : types.PaymentBlockReason not null default 'MANUAL_BLOCK';
  status           : types.InvoiceStatus not null default 'BLOCKED';
  releasedBy       : String(100);
  releasedAt       : Timestamp;
  items            : Composition of many SupplierInvoiceItems
                       on items.parent = $self;
}

/**
 * Supplier Invoice line items compared against PO Items (price) and GR Items (quantity).
 */
entity SupplierInvoiceItems : cuid, types.PricedLineItemBase {
  parent   : Association to SupplierInvoices not null;
  poItemNo : types.ItemNumber not null;
}

// =============================================================================
// 5. Company Tolerance Configuration
// =============================================================================

/**
 * Per-company tolerance thresholds that tell the agent whether a variance is
 * minor/reviewable (eligible for HITL approval) or a real/critical difference
 * (auto-rejected/kept blocked).
 */
entity ToleranceConfigs : cuid, managed, types.CompanyScoped {
  maxPriceVariancePct    : types.Percentage not null default 2.00;   // e.g., 2.00%
  maxPriceVarianceAmount : types.Amount not null default 100.00;     // e.g., 100.00 max absolute diff
  maxQtyVariancePct      : types.Percentage not null default 0.00;   // 0% = do not pay for unreceived goods
  bankChangeCooldownDays : Integer not null default 7;               // Flag bank changes within N days
}

// =============================================================================
// 6. Agent Investigations & Human-in-the-Loop Audit Trail
// =============================================================================

/**
 * Persists every LangGraph agent investigation for a blocked invoice,
 * including the threadId for HITL resume, computed variances, AI explanation,
 * and final approval/rejection audit metadata.
 */
entity AgentInvestigations : cuid, managed, types.CompanyScoped {
  threadId           : String(64) not null;
  invoice            : Association to SupplierInvoices not null;
  variance           : types.VarianceSummary;
  riskLevel          : types.RiskLevel not null;
  recommendation     : types.AgentRecommendation not null;
  aiSummary          : LargeString;        // Plain-English diagnosis shown to the user
  lineComparisonJson : LargeString;        // Structured PO vs. GR vs. IR line-item diff for UI
  outcomeStatus      : types.InvoiceStatus not null;
  decidedBy          : String(100);        // User ID or 'AI_AGENT' for auto-rejected cases
  decidedAt          : Timestamp;
  decisionComment    : String(500);
}
