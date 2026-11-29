// Runs once when a server instance starts: connects the Quality portal's results to Purchase and
// Production, and sets the subscription check, before any request is served.
export async function register() {
  if (process.env.NEXT_RUNTIME === 'nodejs') {
    const { registerQualityHandlers } = await import('./src/quality-bridge');
    registerQualityHandlers();
    // Sales invoices and Purchase bills reach the company's accounts software (Zoho, QuickBooks, Xero, Tally).
    const { registerAccountingBridge } = await import('./src/accounting/bridge');
    registerAccountingBridge();
    // Changes are refused once a company's subscription period has ended.
    const { registerSubscriptionGate } = await import('./src/billing/gate');
    registerSubscriptionGate();
    // Adding a worker from a portal (crew timesheets) uses the plan's people and seat limits.
    const { registerPersonLimitGate } = await import('./src/billing/gate');
    registerPersonLimitGate();
    // Portal actions are refused for people who may not open that portal (they can be called directly).
    const { registerPortalAccessGate } = await import('./src/portal-gate');
    registerPortalAccessGate();
  }
}
