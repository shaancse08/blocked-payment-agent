namespace sap.blockedpayment.types;

// =============================================================================
// 1. Reusable Scalar Types (SAP-aligned domain primitives)
// =============================================================================

/** SAP Company Code (e.g., '1000', '2000') - used for xssec row-level security */
type CompanyCode    : String(4);

/** 10-character SAP document number (PO, GR, or Invoice number) */
type DocumentNumber : String(10);

/** Line item number within a document (e.g., '00010', '00020') */
type ItemNumber     : String(5);

/** Unique business identifier for a supplier/vendor */
type SupplierId     : String(10);

/** Material / product master identifier */
type MaterialCode   : String(18);

/** ISO 4217 currency code (e.g., 'EUR', 'USD') */
type CurrencyCode   : String(3);

/** Unit of measure (e.g., 'EA', 'BOX', 'KG') */
type UnitOfMeasure  : String(3);

/** 4-digit fiscal year (e.g., '2026') */
type FiscalYear     : String(4);

/** Monetary amount with 2 decimal places */
type Amount         : Decimal(15, 2);

/** Item quantity with 3 decimal places */
type Quantity       : Decimal(13, 3);

/** Percentage value (e.g., 2.50 represents 2.50%) */
type Percentage     : Decimal(5, 2);

// =============================================================================
// 2. Reusable Enum Types (Controlled Statuses & Reason Codes)
// =============================================================================

/** Lifecycle and compliance status of a supplier master record */
type SupplierStatus : String(20) enum {
  ACTIVE;
  BLOCKED;
  UNDER_REVIEW;
}

/** Reason why a supplier invoice is blocked for payment in SAP */
type PaymentBlockReason : String(20) enum {
  NONE;             // No active payment block
  PRICE_VARIANCE;   // IR unit price or total differs from PO price
  QTY_VARIANCE;     // IR billed quantity differs from GR received quantity
  DATE_VARIANCE;    // Delivery or invoice date outside allowed tolerance
  SUPPLIER_BLOCK;   // Supplier master is blocked or failed risk/bank check
  QUALITY_HOLD;     // Goods Receipt failed or is still in quality inspection
  MANUAL_BLOCK;     // Manually blocked by Accounts Payable
}

/** Processing state of a supplier invoice within the Blocked Payment workflow */
type InvoiceStatus : String(20) enum {
  BLOCKED;          // Blocked in SAP, pending agent investigation
  PENDING_APPROVAL; // Agent found minor/reviewable variance; awaiting human approval
  RELEASED;         // Authorized user approved and released the payment block
  REJECTED;         // Agent detected a real/critical difference; kept blocked/rejected
}

/** Warehouse quality inspection outcome for a Goods Receipt */
type QualityStatus : String(20) enum {
  PASSED;
  IN_INSPECTION;
  FAILED;
}

/** Risk severity assessed by the AI agent */
type RiskLevel : String(10) enum {
  LOW;
  MEDIUM;
  HIGH;
}

/** Decision recommended by the AI agent */
type AgentRecommendation : String(20) enum {
  APPROVE;
  REJECT;
}

// =============================================================================
// 3. Reusable Structured Types
// =============================================================================

/** Postal address structure for suppliers */
type Address {
  street     : String(100);
  city       : String(60);
  country    : String(3);
  postalCode : String(15);
}

/** Supplier bank account metadata (used to detect recent bank-change fraud risk) */
type BankDetails {
  bankName      : String(80);
  iban          : String(34);
  lastChangedOn : Date;
}

/** Computed 3-way match (PO vs. GR vs. IR) and supplier risk summary */
type VarianceSummary {
  priceDiffAmount  : Amount;      // Total IR amount minus PO expected amount
  priceDiffPct     : Percentage;  // Percentage price variance
  qtyDiff          : Quantity;    // Total IR billed qty minus GR received qty
  hasSupplierIssue : Boolean;     // True if supplier is blocked, invalid tax ID, or recent bank change
  isRealDifference : Boolean;     // True if variance breaches tolerance or supplier check fails
}

// =============================================================================
// 4. Reusable Aspects
// =============================================================================

/**
 * Enforces a consistent `companyCode` field on every entity
 * so CAP `@restrict` annotations can filter by `$user.CompanyCode` (xssec).
 */
aspect CompanyScoped {
  companyCode : CompanyCode not null;
}

/**
 * Common fields shared across PO Items, Goods Receipt Items, and Invoice Items.
 */
aspect LineItemBase {
  itemNo      : ItemNumber not null;
  material    : MaterialCode not null;
  description : String(100);
  quantity    : Quantity not null;
  uom         : UnitOfMeasure default 'EA';
}

/**
 * Extends LineItemBase with pricing fields for documents that carry monetary values
 * (Purchase Order Items and Supplier Invoice Items).
 */
aspect PricedLineItemBase : LineItemBase {
  unitPrice   : Amount not null;
  netAmount   : Amount not null;
}
