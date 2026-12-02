import type { InvoiceProps } from '../entities/invoice.js';
import type { DocumentSeries } from '../../../../general-data/movement-types/domain/document-series.js';

export interface SalesTicketConversionResult {
  invoiceId: number;
  sourceNumber: string;
  number: string;
  issuedAt: string;
}

export interface SalesTicketConversionPreview {
  sourceNumber: string;
  targetType: string;
  issuedAt: string;
  total: number;
  balance: number;
  currency: string;
  version: string | null;
  result: SalesTicketConversionResult | null;
}

export interface SalesTicketConversionSettings {
  fiscalStart: string | null;
  fiscalEnd: string | null;
  series?: DocumentSeries;
}

export interface SalesTicketConversionPosting {
  issuedAt: string;
  series?: DocumentSeries;
}

export interface SalesTicketConversionInput {
  expectedVersion: string;
  requestKey: string;
}

export interface SalesTicketConversionSource {
  invoice: InvoiceProps;
  charge: number;
  paid: number;
  paymentRevision: number;
  canceled: boolean;
  result: SalesTicketConversionResult | null;
}

export interface SalesTicketConversionDataSource {
  source(invoiceId: number): Promise<SalesTicketConversionSource | null>;
  convert(
    invoiceId: number,
    requestKey: string,
    fingerprint: string,
    prepare: (source: SalesTicketConversionSource) => Promise<SalesTicketConversionPosting>,
  ): Promise<SalesTicketConversionResult>;
}
