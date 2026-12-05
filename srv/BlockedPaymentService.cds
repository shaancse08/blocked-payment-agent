using {sap.blockedpayment as db} from '../db/data-model';

@path: '/BlockedPaySRV'
service BlockedPaymentService {
  entity Suppliers           as projection on db.Suppliers;
  entity PurchaseOrders      as projection on db.PurchaseOrders;
  entity GoodsReceipts       as projection on db.GoodsReceipts;
  entity SupplierInvoices    as projection on db.SupplierInvoices;
  entity ToleranceConfigs    as projection on db.ToleranceConfigs;
  entity AgentInvestigations as projection on db.AgentInvestigations;

  action testModel() returns String;
}
