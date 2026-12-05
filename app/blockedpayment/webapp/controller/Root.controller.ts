import Controller from "sap/ui/core/mvc/Controller";
import JSONModel from "sap/ui/model/json/JSONModel";
import Filter from "sap/ui/model/Filter";
import FilterOperator from "sap/ui/model/FilterOperator";
import type Table from "sap/m/Table";
import type ODataListBinding from "sap/ui/model/odata/v4/ODataListBinding";
import type Event from "sap/ui/base/Event";
import type ColumnListItem from "sap/m/ColumnListItem";
import type UIComponent from "sap/ui/core/UIComponent";
import formatter from "../model/formatter";

/**
 * @namespace com.app.blockedpayment.controller
 */
export default class Root extends Controller {
  public readonly formatter = formatter;

  public onInit(): void {
    const viewModel = new JSONModel({
      busy: false,
      selectedStatus: "ALL",
      searchQuery: "",
      kpis: {
        total: 0,
        blocked: 0,
        pending: 0,
        rejected: 0,
        released: 0,
      },
    });
    this.getView()?.setModel(viewModel, "view");

    // Refresh table whenever navigating back to Worklist from Detail page
    const router = (this.getOwnerComponent() as UIComponent)?.getRouter();
    router?.getRoute("RouteRoot")?.attachPatternMatched(this.onRouteMatched, this);
  }

  private onRouteMatched(): void {
    this.onRefresh();
  }

  public onRefresh(): void {
    const table = this.byId("invoicesTable") as Table | undefined;
    const binding = table?.getBinding("items") as ODataListBinding | undefined;
    binding?.refresh();
  }

  public onInvoicesDataReceived(): void {
    const table = this.byId("invoicesTable") as Table | undefined;
    const binding = table?.getBinding("items") as ODataListBinding | undefined;
    if (!binding) return;

    const contexts = binding.getCurrentContexts();
    const kpis = { total: 0, blocked: 0, pending: 0, rejected: 0, released: 0 };

    for (const ctx of contexts) {
      const status = ctx.getProperty("status") as string | undefined;
      kpis.total += 1;
      if (status === "BLOCKED") kpis.blocked += 1;
      else if (status === "PENDING_APPROVAL") kpis.pending += 1;
      else if (status === "REJECTED") kpis.rejected += 1;
      else if (status === "RELEASED") kpis.released += 1;
    }

    const viewModel = this.getView()?.getModel("view") as JSONModel | undefined;
    viewModel?.setProperty("/kpis", kpis);
  }

  public onSearch(event: Event): void {
    const query =
      (event.getParameter("newValue" as never) as string | undefined) ??
      (event.getParameter("query" as never) as string | undefined) ??
      "";
    const viewModel = this.getView()?.getModel("view") as JSONModel | undefined;
    viewModel?.setProperty("/searchQuery", query.trim());
    this.applyFilters();
  }

  public onStatusFilterChange(event: Event): void {
    const item = event.getParameter("item" as never) as { getKey(): string } | undefined;
    const key = item?.getKey() ?? "ALL";
    const viewModel = this.getView()?.getModel("view") as JSONModel | undefined;
    viewModel?.setProperty("/selectedStatus", key);
    this.applyFilters();
  }

  private applyFilters(): void {
    const table = this.byId("invoicesTable") as Table | undefined;
    const binding = table?.getBinding("items") as ODataListBinding | undefined;
    const viewModel = this.getView()?.getModel("view") as JSONModel | undefined;
    if (!binding || !viewModel) return;

    const selectedStatus = viewModel.getProperty("/selectedStatus") as string;
    const searchQuery = viewModel.getProperty("/searchQuery") as string;

    const filters: Filter[] = [];

    if (selectedStatus && selectedStatus !== "ALL") {
      filters.push(new Filter("status", FilterOperator.EQ, selectedStatus));
    }

    if (searchQuery) {
      filters.push(
        new Filter({
          filters: [
            new Filter("invoiceNumber", FilterOperator.Contains, searchQuery),
            new Filter("purchaseOrder/poNumber", FilterOperator.Contains, searchQuery),
            new Filter("supplier/name", FilterOperator.Contains, searchQuery),
          ],
          and: false,
        })
      );
    }

    binding.filter(filters);
  }

  public onInvoicePress(event: Event): void {
    const item = event.getSource() as ColumnListItem;
    const ctx = item.getBindingContext();
    const invoiceId = ctx?.getProperty("ID") as string | undefined;
    if (!invoiceId) return;

    const router = (this.getOwnerComponent() as UIComponent)?.getRouter();
    router?.navTo("RouteInvoiceDetail", { invoiceId });
  }
}
