import cds from "@sap/cds";
import type {
  BlockedPaymentGraphState,
  BlockedPaymentStateUpdate,
  GoodsReceiptContext,
  GoodsReceiptItemContext,
  InvoiceContext,
  InvoiceItemContext,
  PurchaseOrderContext,
  PurchaseOrderItemContext,
  SupplierBankDetailContext,
  SupplierContext,
  ToleranceContext,
} from "../state.js";

/**
 * Node 1: fetchContextNode
 *
 * Loads all SAP P2P documents needed for the 3-way match & supplier risk check:
 *   1. Supplier Invoice (IR) + Line Items
 *   2. Supplier Master + Composed Bank Details
 *   3. Purchase Order (PO) + Line Items
 *   4. All Goods Receipts (GR) + Line Items for that PO (supports partial deliveries)
 *   5. Company-specific Tolerance Configuration
 *
 * Security: If `state.companyCode` is provided (from xssec / logged-in user),
 * queries are strictly scoped to that Company Code.
 */
export async function fetchContextNode(
  state: BlockedPaymentGraphState
): Promise<BlockedPaymentStateUpdate> {
  const { SELECT } = cds.ql;
  const {
    SupplierInvoices,
    SupplierInvoiceItems,
    Suppliers,
    SupplierBankDetails,
    PurchaseOrders,
    PurchaseOrderItems,
    GoodsReceipts,
    GoodsReceiptItems,
    ToleranceConfigs,
  } = cds.entities("sap.blockedpayment");

  // 1. Fetch Blocked Supplier Invoice (IR) Header
  //    Strictly filters for paymentBlock = true (and companyCode when provided)
  const invoiceFilter: Record<string, string | boolean> = {
    ID: state.invoiceId,
    paymentBlock: true,
  };
  if (state.companyCode) {
    invoiceFilter.companyCode = state.companyCode;
  }

  const rawInvoice = await SELECT.one.from(SupplierInvoices).where(invoiceFilter);
  if (!rawInvoice) {
    throw new Error(
      `Blocked invoice '${state.invoiceId}' not found${
        state.companyCode ? ` for Company Code '${state.companyCode}'` : ""
      } (it may not be blocked or may already be released).`
    );
  }

  const companyCode: string = rawInvoice.companyCode;

  // 2. Fetch Invoice Line Items, Supplier (+Bank), PO (+Items), GRs, and Tolerance in parallel
  const [
    rawInvoiceItems,
    rawSupplier,
    rawBankDetails,
    rawPO,
    rawPOItems,
    rawGRs,
    rawTolerance,
  ] = await Promise.all([
    SELECT.from(SupplierInvoiceItems).where({ parent_ID: rawInvoice.ID }),
    SELECT.one.from(Suppliers).where({ ID: rawInvoice.supplier_ID, companyCode }),
    SELECT.from(SupplierBankDetails).where({ parent_ID: rawInvoice.supplier_ID }),
    SELECT.one.from(PurchaseOrders).where({ ID: rawInvoice.purchaseOrder_ID, companyCode }),
    SELECT.from(PurchaseOrderItems).where({ parent_ID: rawInvoice.purchaseOrder_ID }),
    SELECT.from(GoodsReceipts).where({ purchaseOrder_ID: rawInvoice.purchaseOrder_ID, companyCode }),
    SELECT.one.from(ToleranceConfigs).where({ companyCode }),
  ]);

  if (!rawSupplier) {
    throw new Error(`Supplier '${rawInvoice.supplier_ID}' not found for Company Code '${companyCode}'.`);
  }
  if (!rawPO) {
    throw new Error(`Purchase Order '${rawInvoice.purchaseOrder_ID}' not found for Company Code '${companyCode}'.`);
  }

  // 3. Fetch Goods Receipt Line Items across all GRs for this PO (supports partial deliveries)
  const grIds: string[] = rawGRs.map((gr: { ID: string }) => gr.ID);
  const rawGRItems =
    grIds.length > 0
      ? await SELECT.from(GoodsReceiptItems).where({ parent_ID: { in: grIds } })
      : [];

  // 4. Map raw DB records into strongly typed State Context objects
  const invoice: InvoiceContext = {
    ID: rawInvoice.ID,
    invoiceNumber: rawInvoice.invoiceNumber,
    fiscalYear: rawInvoice.fiscalYear,
    companyCode,
    supplier_ID: rawInvoice.supplier_ID,
    purchaseOrder_ID: rawInvoice.purchaseOrder_ID,
    invoiceDate: rawInvoice.invoiceDate,
    dueDate: rawInvoice.dueDate,
    cashDiscountDate: rawInvoice.cashDiscountDate ?? null,
    currency: rawInvoice.currency,
    taxAmount: Number(rawInvoice.taxAmount ?? 0),
    freightAmount: Number(rawInvoice.freightAmount ?? 0),
    totalAmount: Number(rawInvoice.totalAmount),
    paymentBlock: Boolean(rawInvoice.paymentBlock),
    blockReason: rawInvoice.blockReason,
    status: rawInvoice.status,
    items: rawInvoiceItems.map(
      (item: Record<string, unknown>): InvoiceItemContext => ({
        itemNo: String(item.itemNo),
        poItemNo: String(item.poItemNo),
        material: String(item.material),
        description: item.description ? String(item.description) : null,
        quantity: Number(item.quantity),
        uom: item.uom ? String(item.uom) : "EA",
        unitPrice: Number(item.unitPrice),
        netAmount: Number(item.netAmount),
      })
    ),
  };

  const supplier: SupplierContext = {
    ID: rawSupplier.ID,
    companyCode: rawSupplier.companyCode,
    supplierId: rawSupplier.supplierId,
    name: rawSupplier.name,
    status: rawSupplier.status,
    paymentBlock: Boolean(rawSupplier.paymentBlock),
    paymentTerms: rawSupplier.paymentTerms ?? null,
    taxId: rawSupplier.taxId ?? null,
    taxIdValid: Boolean(rawSupplier.taxIdValid),
    bankDetails: rawBankDetails.map(
      (b: Record<string, unknown>): SupplierBankDetailContext => ({
        bankCountry: b.bankCountry ? String(b.bankCountry) : null,
        bankName: String(b.bankName),
        iban: String(b.iban),
        swiftCode: b.swiftCode ? String(b.swiftCode) : null,
        isPrimary: Boolean(b.isPrimary),
        lastChangedOn: b.lastChangedOn ? String(b.lastChangedOn) : null,
      })
    ),
  };

  const purchaseOrder: PurchaseOrderContext = {
    ID: rawPO.ID,
    poNumber: rawPO.poNumber,
    companyCode: rawPO.companyCode,
    orderDate: rawPO.orderDate,
    expectedDeliveryDate: rawPO.expectedDeliveryDate ?? null,
    currency: rawPO.currency,
    totalAmount: Number(rawPO.totalAmount),
    buyerName: rawPO.buyerName ?? null,
    items: rawPOItems.map(
      (item: Record<string, unknown>): PurchaseOrderItemContext => ({
        itemNo: String(item.itemNo),
        material: String(item.material),
        description: item.description ? String(item.description) : null,
        quantity: Number(item.quantity),
        uom: item.uom ? String(item.uom) : "EA",
        unitPrice: Number(item.unitPrice),
        netAmount: Number(item.netAmount),
      })
    ),
  };

  const goodsReceipts: GoodsReceiptContext[] = rawGRs.map(
    (gr: Record<string, unknown>): GoodsReceiptContext => ({
      ID: String(gr.ID),
      grNumber: String(gr.grNumber),
      companyCode: String(gr.companyCode),
      postingDate: String(gr.postingDate),
      warehouseLocation: gr.warehouseLocation ? String(gr.warehouseLocation) : null,
      qualityStatus: gr.qualityStatus as GoodsReceiptContext["qualityStatus"],
      items: rawGRItems
        .filter((item: Record<string, unknown>) => item.parent_ID === gr.ID)
        .map(
          (item: Record<string, unknown>): GoodsReceiptItemContext => ({
            itemNo: String(item.itemNo),
            poItemNo: String(item.poItemNo),
            material: String(item.material),
            description: item.description ? String(item.description) : null,
            quantity: Number(item.quantity),
            uom: item.uom ? String(item.uom) : "EA",
          })
        ),
    })
  );

  // Fall back to safe defaults if no ToleranceConfigs row exists for the Company Code
  const tolerance: ToleranceContext = rawTolerance
    ? {
        companyCode,
        maxPriceVariancePct: Number(rawTolerance.maxPriceVariancePct),
        maxPriceVarianceAmount: Number(rawTolerance.maxPriceVarianceAmount),
        maxQtyVariancePct: Number(rawTolerance.maxQtyVariancePct),
        bankChangeCooldownDays: Number(rawTolerance.bankChangeCooldownDays),
      }
    : {
        companyCode,
        maxPriceVariancePct: 2.0,
        maxPriceVarianceAmount: 100.0,
        maxQtyVariancePct: 0.0,
        bankChangeCooldownDays: 7,
      };

  const logEntry =
    `Step 1 — Documents Loaded: Invoice ${invoice.invoiceNumber} (Company Code ${companyCode}), ` +
    `Supplier ${supplier.name} (${supplier.bankDetails.length} bank account(s)), ` +
    `PO ${purchaseOrder.poNumber} (${purchaseOrder.items.length} item(s)), ` +
    `and ${goodsReceipts.length} Goods Receipt(s).`;

  console.log(`\n[Node 1: fetchContextNode] ${logEntry}`);

  return {
    companyCode,
    invoice,
    supplier,
    purchaseOrder,
    goodsReceipts,
    tolerance,
    executionLog: [logEntry],
  };
}
