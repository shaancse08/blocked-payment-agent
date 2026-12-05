using {BlockedPaymentService} from './BlockedPaymentService';

// =============================================================================
// Service-Level Authentication (xssec / XSUAA)
// =============================================================================
annotate BlockedPaymentService with @(requires: 'authenticated-user');

// =============================================================================
// Entity-Level Row Security (`companyCode = $user.CompanyCode`)
//   - APClerk:    READ access for assigned Company Code(s)
//   - APApprover: Full access for assigned Company Code(s)
// =============================================================================
annotate BlockedPaymentService.Suppliers with @(restrict: [
  { grant: ['READ'], to: 'APClerk',    where: 'companyCode = $user.CompanyCode' },
  { grant: ['*'],    to: 'APApprover', where: 'companyCode = $user.CompanyCode' }
]);

annotate BlockedPaymentService.PurchaseOrders with @(restrict: [
  { grant: ['READ'], to: 'APClerk',    where: 'companyCode = $user.CompanyCode' },
  { grant: ['*'],    to: 'APApprover', where: 'companyCode = $user.CompanyCode' }
]);

annotate BlockedPaymentService.GoodsReceipts with @(restrict: [
  { grant: ['READ'], to: 'APClerk',    where: 'companyCode = $user.CompanyCode' },
  { grant: ['*'],    to: 'APApprover', where: 'companyCode = $user.CompanyCode' }
]);

annotate BlockedPaymentService.SupplierInvoices with @(restrict: [
  { grant: ['READ'], to: 'APClerk',    where: 'companyCode = $user.CompanyCode' },
  { grant: ['*'],    to: 'APApprover', where: 'companyCode = $user.CompanyCode' }
]);

annotate BlockedPaymentService.ToleranceConfigs with @(restrict: [
  { grant: ['READ'], to: 'APClerk',    where: 'companyCode = $user.CompanyCode' },
  { grant: ['*'],    to: 'APApprover', where: 'companyCode = $user.CompanyCode' }
]);

annotate BlockedPaymentService.AgentInvestigations with @(restrict: [
  { grant: ['READ'], to: 'APClerk',    where: 'companyCode = $user.CompanyCode' },
  { grant: ['*'],    to: 'APApprover', where: 'companyCode = $user.CompanyCode' }
]);

// =============================================================================
// Action-Level Role Enforcement
// =============================================================================
annotate BlockedPaymentService.analyzeBlockedInvoice with @(requires: [
  'APClerk',
  'APApprover'
]);

annotate BlockedPaymentService.approveBlockedInvoice with @(requires: 'APApprover');
