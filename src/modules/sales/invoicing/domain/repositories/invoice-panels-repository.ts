import type { StampingSimulation } from '../datasources/stamping-simulation-data-source.js';
import type { SandboxStampView } from '../datasources/sandbox-invoice-stamp.js';
import type { SalesTicketConversionPreview } from '../datasources/sales-ticket-conversion-data-source.js';
import type { TruckSettlementLoad } from '../truck-settlement.js';

export const invoicePanelKeys = [
  'auxiliary', 'boxes', 'classifications', 'comments', 'ct', 'print', 'lots', 'pieces', 'seal',
  'ticket-to-invoice', 'transfer', 'edit-pieces', 'truck-settlement',
] as const;

export type InvoicePanelKey = typeof invoicePanelKeys[number];
export type InvoicePanelSection = 'actions' | 'summaries';

export interface InvoicePrintCompany {
  name: string;
  addressLines: string[];
}

export interface InvoicePanelResult {
  invoice: { id: number; number: string };
  key: InvoicePanelKey;
  section: InvoicePanelSection;
  button: string;
  available: boolean;
  source: 'mysql' | 'postgres' | 'static';
  items: Array<Record<string, unknown>>;
  summary?: Record<string, unknown>;
  readOnly?: boolean;
  reason?: string;
  stampingSimulation?: { result: StampingSimulation | null };
  sandboxStamping?: SandboxStampView;
  printCompany?: InvoicePrintCompany;
  ticketConversion?: SalesTicketConversionPreview;
  truckSettlement?: TruckSettlementLoad;
}

export interface InvoicePanelsRepository {
  getPanel(invoiceId: number, key: InvoicePanelKey): Promise<InvoicePanelResult | null>;
}
