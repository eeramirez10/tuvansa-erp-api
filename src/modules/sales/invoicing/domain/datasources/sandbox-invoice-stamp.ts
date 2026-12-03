export type SandboxStampProvider = 'facturama' | 'factura-digital';

export interface SandboxStampResult {
  id: string;
  uuid: string;
  xml: Buffer;
  certifierRfc: string | null;
  recovered: boolean;
}

export type SandboxStampState = 'ready' | 'blocked' | 'sending' | 'uncertain' | 'rejected' | 'stamped';

export interface SandboxStampPreview {
  version: string;
  receiver: { taxId: string; name: string; fiscalRegime: string; postalCode: string };
  cfdiUses: { code: string; label: string }[];
  items: {
    code: string; description: string; productCode: string; unitCode: string;
    quantity: number; unitPrice: number; subtotal: number; discount: number; tax: number; total: number;
  }[];
}

export interface SandboxStampDraft {
  preview: SandboxStampPreview;
  request(cfdiUse: string): object;
}

export interface SandboxStampReview {
  expectedVersion: string;
  cfdiUse: string;
}

export interface SandboxStampView {
  provider: SandboxStampProvider;
  state: SandboxStampState;
  canSubmit: boolean;
  reason: string | null;
  providerId: string | null;
  uuid: string | null;
  issuedAt: string | null;
  preview?: SandboxStampPreview;
}

export interface SandboxStampEntry {
  provider: SandboxStampProvider;
  state: 'sending' | 'uncertain' | 'rejected' | 'stamped';
  reason: string | null;
  canRetry: boolean;
  providerId: string | null;
  uuid: string | null;
  issuedAt: string;
}

export interface SandboxInvoiceStampStore {
  find(invoiceId: number): Promise<SandboxStampEntry | null>;
  claim(invoiceId: number, actor: string, payload: object | null): Promise<{ token: string; payload: unknown } | null>;
  finish(invoiceId: number, token: string, outcome: SandboxStampResult | {
    state: 'uncertain' | 'rejected'; reason: string;
  }): Promise<SandboxStampEntry>;
  xml(invoiceId: number): Promise<Buffer | null>;
}
