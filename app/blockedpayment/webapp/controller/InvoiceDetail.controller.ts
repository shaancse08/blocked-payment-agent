import Controller from "sap/ui/core/mvc/Controller";
import JSONModel from "sap/ui/model/json/JSONModel";
import MessageToast from "sap/m/MessageToast";
import MessageBox from "sap/m/MessageBox";
import Dialog from "sap/m/Dialog";
import Button from "sap/m/Button";
import TextArea from "sap/m/TextArea";
import Label from "sap/m/Label";
import VBox from "sap/m/VBox";
import { ButtonType } from "sap/m/library";
import type Event from "sap/ui/base/Event";
import type UIComponent from "sap/ui/core/UIComponent";
import formatter from "../model/formatter";

interface LineComparisonRow {
  poItemNo: string;
  material: string;
  description?: string | null;
  poQty: number;
  grQty: number;
  irQty: number;
  qtyDiff: number;
  poUnitPrice: number;
  irUnitPrice: number;
  priceDiffAmount: number;
  withinTolerance: boolean;
  notes?: string[];
  notesText?: string;
}

/**
 * @namespace com.app.blockedpayment.controller
 */
export default class InvoiceDetail extends Controller {
  public readonly formatter = formatter;
  private currentInvoiceId = "";
  private approveDialog?: Dialog;

  public onInit(): void {
    const detailModel = new JSONModel({
      busy: false,
      agentRunning: false,
      invoice: { items: [], supplier: { bankDetails: [] }, purchaseOrder: {} },
      hasInvestigation: false,
      latestInvestigation: null,
      activeThreadId: "",
      canAnalyze: false,
      canApprove: false,
      bannerText: "",
      lineComparisons: [] as LineComparisonRow[],
      executionLog: [] as string[],
    });
    this.getView()?.setModel(detailModel, "detail");

    const router = (this.getOwnerComponent() as UIComponent)?.getRouter();
    router
      ?.getRoute("RouteInvoiceDetail")
      ?.attachPatternMatched(this.onRouteMatched, this);
  }

  private onRouteMatched(event: Event): void {
    const args = event.getParameter("arguments" as never) as { invoiceId?: string };
    if (!args?.invoiceId) return;

    // Reset previous invoice's agent state & execution trace so stale data never bleeds across invoices
    const detailModel = this.getView()?.getModel("detail") as JSONModel | undefined;
    if (detailModel && this.currentInvoiceId !== args.invoiceId) {
      detailModel.setProperty("/hasInvestigation", false);
      detailModel.setProperty("/latestInvestigation", null);
      detailModel.setProperty("/activeThreadId", "");
      detailModel.setProperty("/canAnalyze", false);
      detailModel.setProperty("/canApprove", false);
      detailModel.setProperty("/lineComparisons", []);
      detailModel.setProperty("/executionLog", []);
      detailModel.setProperty("/bannerText", "");
    }

    this.currentInvoiceId = args.invoiceId;
    void this.loadInvoiceDetail();
  }

  public onRefreshDetail(): void {
    void this.loadInvoiceDetail();
  }

  public onNavBack(): void {
    const router = (this.getOwnerComponent() as UIComponent)?.getRouter();
    router?.navTo("RouteRoot");
  }

  private async loadInvoiceDetail(): Promise<void> {
    const detailModel = this.getView()?.getModel("detail") as JSONModel | undefined;
    if (!detailModel || !this.currentInvoiceId) return;

    detailModel.setProperty("/busy", true);
    try {
      const invUrl = `/BlockedPaySRV/SupplierInvoices(${this.currentInvoiceId})?$expand=items,purchaseOrder,supplier($expand=bankDetails)`;
      const invRes = await fetch(invUrl, { credentials: "same-origin" });

      if (!invRes.ok) {
        const errText = await this.extractODataError(invRes);
        MessageBox.error(errText || `Failed to load invoice (${invRes.status}).`);
        return;
      }

      const invoice = await invRes.json();

      // Load latest persisted AgentInvestigation for this invoice (if any)
      // Fetch user-scoped investigations ordered newest-first and match by invoice_ID
      // (avoids OData V4 unquoted UUID literal errors on non-hex seeded IDs)
      const auditUrl = `/BlockedPaySRV/AgentInvestigations?$orderby=createdAt desc`;
      const auditRes = await fetch(auditUrl, { credentials: "same-origin" });
      let latestInvestigation: Record<string, unknown> | null = null;
      let lineComparisons: LineComparisonRow[] = [];

      if (auditRes.ok) {
        const auditData = await auditRes.json();
        const rows = Array.isArray(auditData.value) ? auditData.value : [];
        const match = rows.find(
          (row: Record<string, unknown>) => row.invoice_ID === this.currentInvoiceId
        );
        if (match) {
          latestInvestigation = match;
          lineComparisons = this.parseLineComparisons(
            latestInvestigation?.lineComparisonJson as string | undefined
          );
        }
      }

      const status = invoice.status as string;
      const activeThreadId =
        status === "PENDING_APPROVAL" && latestInvestigation?.threadId
          ? String(latestInvestigation.threadId)
          : "";

      detailModel.setProperty("/invoice", invoice);
      detailModel.setProperty("/hasInvestigation", Boolean(latestInvestigation));
      detailModel.setProperty("/latestInvestigation", latestInvestigation);
      detailModel.setProperty("/lineComparisons", lineComparisons);
      detailModel.setProperty("/activeThreadId", activeThreadId);
      detailModel.setProperty(
        "/canAnalyze",
        Boolean(invoice.paymentBlock) && status !== "PENDING_APPROVAL"
      );
      detailModel.setProperty(
        "/canApprove",
        status === "PENDING_APPROVAL" && Boolean(activeThreadId)
      );
      detailModel.setProperty("/bannerText", this.buildBannerText(invoice));
    } catch (err) {
      MessageBox.error(
        err instanceof Error ? err.message : "Unexpected error loading invoice."
      );
    } finally {
      detailModel.setProperty("/busy", false);
    }
  }

  public async onRunAgent(): Promise<void> {
    const detailModel = this.getView()?.getModel("detail") as JSONModel | undefined;
    if (!detailModel || !this.currentInvoiceId) return;

    detailModel.setProperty("/busy", true);
    detailModel.setProperty("/agentRunning", true);

    try {
      const res = await fetch("/BlockedPaySRV/analyzeBlockedInvoice", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ invoiceId: this.currentInvoiceId }),
      });

      if (!res.ok) {
        const errText = await this.extractODataError(res);
        MessageBox.error(errText || `Agent analysis failed (${res.status}).`);
        return;
      }

      const result = await res.json();
      detailModel.setProperty("/executionLog", result.executionLog ?? []);

      if (result.waitingForHuman) {
        MessageToast.show(
          "Minor variance within tolerance — awaiting authorized APApprover sign-off."
        );
      } else {
        MessageToast.show(
          `AI Agent auto-rejected invoice (${result.outcomeStatus}) due to real difference.`
        );
      }

      await this.loadInvoiceDetail();
    } catch (err) {
      MessageBox.error(
        err instanceof Error ? err.message : "Unexpected error running AI Agent."
      );
    } finally {
      detailModel.setProperty("/busy", false);
      detailModel.setProperty("/agentRunning", false);
    }
  }

  public onOpenApproveDialog(): void {
    const commentArea = new TextArea({
      width: "100%",
      rows: 3,
      placeholder: "Enter approval comment (e.g., Verified minor freight surcharge)...",
    });

    this.approveDialog?.destroy();
    this.approveDialog = new Dialog({
      title: "Approve & Release Payment Block",
      type: "Message",
      content: [
        new VBox({
          items: [
            new Label({
              text: "This secured action verifies your APApprover role and Company Code before resuming LangGraph and releasing the SAP payment block.",
              wrapping: true,
            }),
            commentArea,
          ],
        }),
      ],
      beginButton: new Button({
        text: "Confirm Release",
        type: ButtonType.Accept,
        press: () => {
          const comment = commentArea.getValue();
          this.approveDialog?.close();
          void this.executeApprove(comment);
        },
      }),
      endButton: new Button({
        text: "Cancel",
        press: () => {
          this.approveDialog?.close();
        },
      }),
    });

    this.approveDialog.open();
  }

  private async executeApprove(comment: string): Promise<void> {
    const detailModel = this.getView()?.getModel("detail") as JSONModel | undefined;
    if (!detailModel) return;

    const threadId = detailModel.getProperty("/activeThreadId") as string;
    if (!threadId) {
      MessageBox.warning("No active HITL thread found. Please re-run the AI Agent.");
      return;
    }

    detailModel.setProperty("/busy", true);
    detailModel.setProperty("/agentRunning", true);

    try {
      const res = await fetch("/BlockedPaySRV/approveBlockedInvoice", {
        method: "POST",
        credentials: "same-origin",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ threadId, comment }),
      });

      if (!res.ok) {
        const errText = await this.extractODataError(res);
        MessageBox.error(errText || `Approval failed (${res.status}).`);
        return;
      }

      const result = await res.json();
      detailModel.setProperty("/executionLog", result.executionLog ?? []);
      MessageToast.show(
        `Payment block released for Invoice ${result.invoiceNumber} by ${result.decidedBy}!`
      );

      await this.loadInvoiceDetail();
    } catch (err) {
      MessageBox.error(
        err instanceof Error ? err.message : "Unexpected error approving invoice."
      );
    } finally {
      detailModel.setProperty("/busy", false);
      detailModel.setProperty("/agentRunning", false);
    }
  }

  private parseLineComparisons(jsonStr?: string): LineComparisonRow[] {
    if (!jsonStr) return [];
    try {
      const parsed = JSON.parse(jsonStr) as LineComparisonRow[];
      return parsed.map((row) => ({
        ...row,
        notesText: Array.isArray(row.notes) ? row.notes.join(" | ") : "",
      }));
    } catch {
      return [];
    }
  }

  private buildBannerText(invoice: Record<string, unknown>): string {
    switch (invoice.status) {
      case "BLOCKED":
        return "This invoice is blocked for payment in SAP. Click 'Run AI Agent' to verify Supplier Details, PO, GR, and IR.";
      case "PENDING_APPROVAL":
        return "AI Agent verified a minor variance within tolerance with clean Supplier & GR checks. Review the 3-Way Match below and click 'Approve & Release Payment' (APApprover role required).";
      case "REJECTED":
        return "AI Agent detected a real variance or compliance/risk flag and automatically kept this invoice blocked/rejected. No manual rejection is required.";
      case "RELEASED":
        return `Payment block has been released by ${invoice.releasedBy || "Approver"} at ${invoice.releasedAt || ""}.`;
      default:
        return "";
    }
  }

  private async extractODataError(res: Response): Promise<string> {
    try {
      const body = await res.json();
      return body?.error?.message || res.statusText;
    } catch {
      return res.statusText;
    }
  }
}
