import type {
  BlockedPaymentGraphState,
  BlockedPaymentStateUpdate,
  LineComparison,
  VarianceSummary,
} from "../state.js";

const MS_PER_DAY = 1000 * 60 * 60 * 24;

function round(value: number, decimals = 2): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function daysBetween(dateStrA: string, dateStrB: string): number {
  const a = new Date(dateStrA).getTime();
  const b = new Date(dateStrB).getTime();
  if (Number.isNaN(a) || Number.isNaN(b)) return Number.POSITIVE_INFINITY;
  return Math.abs(a - b) / MS_PER_DAY;
}

/**
 * Node 2: verifyMatchNode
 *
 * Deterministic 3-way match (PO vs. GR vs. IR), Supplier compliance/fraud check,
 * and Goods Receipt quality verification.
 *
 * Zero LLM math: every variance and tolerance check is computed in TypeScript
 * so financial numbers are 100% exact before handing findings to SAP AI Core.
 */
export async function verifyMatchNode(
  state: BlockedPaymentGraphState
): Promise<BlockedPaymentStateUpdate> {
  const { invoice, supplier, purchaseOrder, goodsReceipts, tolerance } = state;

  if (!invoice || !supplier || !purchaseOrder || !tolerance) {
    throw new Error(
      "[verifyMatchNode] Missing required context (invoice, supplier, purchaseOrder, or tolerance)."
    );
  }

  // ===========================================================================
  // 1. Supplier Master & Bank-Change Fraud Risk Checks
  // ===========================================================================
  const supplierIssues: string[] = [];

  if (supplier.status !== "ACTIVE") {
    supplierIssues.push(
      `Supplier '${supplier.name}' has status '${supplier.status}' (must be ACTIVE).`
    );
  }

  if (supplier.paymentBlock) {
    supplierIssues.push(
      `Supplier '${supplier.name}' has an active vendor-level payment block.`
    );
  }

  if (!supplier.taxIdValid) {
    supplierIssues.push(
      `Supplier Tax ID '${supplier.taxId ?? "N/A"}' is flagged as invalid.`
    );
  }

  if (supplier.bankDetails.length === 0) {
    supplierIssues.push(
      `Supplier '${supplier.name}' has no bank account details maintained.`
    );
  } else {
    const todayIso = new Date().toISOString().slice(0, 10);
    for (const bank of supplier.bankDetails) {
      if (!bank.lastChangedOn) continue;

      const daysFromToday = daysBetween(todayIso, bank.lastChangedOn);
      const daysFromInvoice = daysBetween(invoice.invoiceDate, bank.lastChangedOn);
      const minDays = Math.min(daysFromToday, daysFromInvoice);

      if (minDays <= tolerance.bankChangeCooldownDays) {
        supplierIssues.push(
          `Bank account '${bank.bankName}' (${bank.iban}) was recently changed on ${bank.lastChangedOn} ` +
            `(within ${tolerance.bankChangeCooldownDays}-day fraud cooldown window).`
        );
      }
    }
  }

  // ===========================================================================
  // 2. Goods Receipt Quality & Existence Checks
  // ===========================================================================
  const qualityIssues: string[] = [];

  if (goodsReceipts.length === 0) {
    qualityIssues.push(
      `No Goods Receipt (GR) has been posted for Purchase Order ${purchaseOrder.poNumber}.`
    );
  } else {
    for (const gr of goodsReceipts) {
      if (gr.qualityStatus === "FAILED") {
        qualityIssues.push(
          `Goods Receipt ${gr.grNumber} FAILED warehouse quality inspection.`
        );
      } else if (gr.qualityStatus === "IN_INSPECTION") {
        qualityIssues.push(
          `Goods Receipt ${gr.grNumber} is still IN_INSPECTION and not cleared for payment.`
        );
      }
    }
  }

  // ===========================================================================
  // 3. Line-by-Line 3-Way Match (PO vs. Summed GRs vs. IR)
  // ===========================================================================
  const poItemMap = new Map(
    purchaseOrder.items.map((item) => [item.itemNo, item])
  );

  // Sum received quantities across ALL GRs per PO item (handles partial deliveries)
  const grQtyByPoItem = new Map<string, number>();
  for (const gr of goodsReceipts) {
    for (const grItem of gr.items) {
      const prev = grQtyByPoItem.get(grItem.poItemNo) ?? 0;
      grQtyByPoItem.set(grItem.poItemNo, round(prev + grItem.quantity, 3));
    }
  }

  const lineComparisons: LineComparison[] = [];
  let totalPoNet = 0;
  let totalPriceDiffAmount = 0;
  let totalQtyDiff = 0;

  for (const irItem of invoice.items) {
    const poItem = poItemMap.get(irItem.poItemNo);
    const poQty = poItem ? poItem.quantity : 0;
    const poUnitPrice = poItem ? poItem.unitPrice : 0;
    const poNetAmount = poItem ? poItem.netAmount : 0;

    const grQty = grQtyByPoItem.get(irItem.poItemNo) ?? 0;
    const irQty = irItem.quantity;
    const irUnitPrice = irItem.unitPrice;
    const irNetAmount = irItem.netAmount;

    const qtyDiff = round(irQty - grQty, 3);
    const qtyDiffPct =
      grQty > 0 ? round((qtyDiff / grQty) * 100, 2) : irQty > 0 ? 100 : 0;

    const priceDiffAmount = round(irNetAmount - poNetAmount, 2);
    const priceDiffPct =
      poNetAmount > 0 ? round((priceDiffAmount / poNetAmount) * 100, 2) : 0;

    const notes: string[] = [];
    let withinTolerance = true;

    if (!poItem) {
      withinTolerance = false;
      notes.push(`PO item ${irItem.poItemNo} not found on PO ${purchaseOrder.poNumber}.`);
    }

    // Quantity check: block if supplier billed more than received above qty tolerance
    if (qtyDiff > 0 && qtyDiffPct > tolerance.maxQtyVariancePct) {
      withinTolerance = false;
      notes.push(
        `Quantity overbilled: IR billed ${irQty} vs. GR received ${grQty} (diff: +${qtyDiff} / +${qtyDiffPct}%, max allowed: ${tolerance.maxQtyVariancePct}%).`
      );
    }

    // Price check: compare against both percentage and absolute tolerance caps
    const breachesPricePct = Math.abs(priceDiffPct) > tolerance.maxPriceVariancePct;
    const breachesPriceAmt = Math.abs(priceDiffAmount) > tolerance.maxPriceVarianceAmount;

    if (breachesPricePct || breachesPriceAmt) {
      withinTolerance = false;
      notes.push(
        `Price variance exceeds tolerance: IR ${irUnitPrice}/unit (${irNetAmount} ${invoice.currency}) vs. ` +
          `PO ${poUnitPrice}/unit (${poNetAmount} ${invoice.currency}) — diff: ${priceDiffAmount >= 0 ? "+" : ""}${priceDiffAmount} ${invoice.currency} (${priceDiffPct}%).`
      );
    } else if (priceDiffAmount !== 0) {
      notes.push(
        `Minor price variance within tolerance: ${priceDiffAmount >= 0 ? "+" : ""}${priceDiffAmount} ${invoice.currency} (${priceDiffPct}% <= ${tolerance.maxPriceVariancePct}% and <= ${tolerance.maxPriceVarianceAmount} ${invoice.currency}).`
      );
    }

    totalPoNet = round(totalPoNet + poNetAmount, 2);
    totalPriceDiffAmount = round(totalPriceDiffAmount + priceDiffAmount, 2);
    totalQtyDiff = round(totalQtyDiff + qtyDiff, 3);

    lineComparisons.push({
      poItemNo: irItem.poItemNo,
      material: irItem.material,
      description: irItem.description ?? null,
      poQty,
      grQty,
      irQty,
      qtyDiff,
      poUnitPrice,
      irUnitPrice,
      poNetAmount,
      irNetAmount,
      priceDiffAmount,
      priceDiffPct,
      withinTolerance,
      notes,
    });
  }

  // ===========================================================================
  // 4. Aggregate VarianceSummary & Real-Difference Classification
  // ===========================================================================
  const overallPriceDiffPct =
    totalPoNet > 0 ? round((totalPriceDiffAmount / totalPoNet) * 100, 2) : 0;
  const hasSupplierIssue = supplierIssues.length > 0;
  const hasLineBreach = lineComparisons.some((c) => !c.withinTolerance);
  const hasTotalPriceBreach =
    Math.abs(totalPriceDiffAmount) > tolerance.maxPriceVarianceAmount ||
    Math.abs(overallPriceDiffPct) > tolerance.maxPriceVariancePct;

  const isRealDifference =
    hasSupplierIssue ||
    qualityIssues.length > 0 ||
    hasLineBreach ||
    hasTotalPriceBreach;

  const varianceSummary: VarianceSummary = {
    priceDiffAmount: totalPriceDiffAmount,
    priceDiffPct: overallPriceDiffPct,
    qtyDiff: totalQtyDiff,
    hasSupplierIssue,
    isRealDifference,
  };

  const matchStatusText = isRealDifference
    ? "Critical variance or compliance risk detected."
    : "Within company tolerance limits.";

  const logEntry =
    `Step 2 — 3-Way Match & Compliance Check: Price Variance ${totalPriceDiffAmount} ${invoice.currency} (${overallPriceDiffPct}%), ` +
    `Qty Variance ${totalQtyDiff}, Supplier Risks: ${supplierIssues.length}, ` +
    `Quality Holds: ${qualityIssues.length} — ${matchStatusText}`;

  console.log(`[Node 2: verifyMatchNode] ${logEntry}`);
  if (supplierIssues.length > 0) console.log("  -> Supplier Issues:", supplierIssues);
  if (qualityIssues.length > 0) console.log("  -> Quality Issues:", qualityIssues);

  return {
    lineComparisons,
    supplierIssues,
    qualityIssues,
    varianceSummary,
    executionLog: [logEntry],
  };
}
