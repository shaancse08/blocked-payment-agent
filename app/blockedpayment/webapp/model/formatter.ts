import { ValueState } from "sap/ui/core/library";

/**
 * Shared UI formatters for Blocked Payment Agent status badges & risk levels.
 */
const formatter = {
  invoiceStatusState(status?: string): ValueState {
    switch (status) {
      case "BLOCKED":
        return ValueState.Warning;
      case "PENDING_APPROVAL":
        return ValueState.Information;
      case "RELEASED":
        return ValueState.Success;
      case "REJECTED":
        return ValueState.Error;
      default:
        return ValueState.None;
    }
  },

  invoiceStatusText(status?: string): string {
    switch (status) {
      case "BLOCKED":
        return "Blocked";
      case "PENDING_APPROVAL":
        return "Pending Approval (HITL)";
      case "RELEASED":
        return "Released";
      case "REJECTED":
        return "Auto-Rejected";
      default:
        return status || "";
    }
  },

  riskLevelState(risk?: string): ValueState {
    switch (risk) {
      case "LOW":
        return ValueState.Success;
      case "MEDIUM":
        return ValueState.Warning;
      case "HIGH":
        return ValueState.Error;
      default:
        return ValueState.None;
    }
  },

  recommendationState(rec?: string): ValueState {
    return rec === "APPROVE" ? ValueState.Success : ValueState.Error;
  },

  blockReasonText(reason?: string): string {
    switch (reason) {
      case "PRICE_VARIANCE":
        return "Price Variance";
      case "QTY_VARIANCE":
        return "Quantity Variance";
      case "DATE_VARIANCE":
        return "Date Variance";
      case "SUPPLIER_BLOCK":
        return "Supplier Block / Risk";
      case "QUALITY_HOLD":
        return "Quality Hold";
      case "MANUAL_BLOCK":
        return "Manual Block";
      default:
        return reason || "None";
    }
  },

  supplierStatusState(status?: string): ValueState {
    return status === "ACTIVE" ? ValueState.Success : ValueState.Error;
  },

  booleanYesNo(val?: boolean): string {
    return val ? "Yes" : "No";
  },

  booleanGoodState(val?: boolean): ValueState {
    return val ? ValueState.Success : ValueState.Error;
  },

  booleanBadState(val?: boolean): ValueState {
    return val ? ValueState.Error : ValueState.Success;
  },

  messageStripType(status?: string): "Information" | "Success" | "Warning" | "Error" {
    switch (status) {
      case "RELEASED":
        return "Success";
      case "REJECTED":
        return "Error";
      case "PENDING_APPROVAL":
        return "Information";
      default:
        return "Warning";
    }
  },
};

export default formatter;
