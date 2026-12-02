export interface SandboxStampResult {
  id: string;
  uuid: string;
  xml: Buffer;
  certifierRfc: string | null;
  recovered: boolean;
}

export type SandboxStampState = 'ready' | 'blocked' | 'sending' | 'uncertain' | 'rejected' | 'stamped';

export interface SandboxStampView {
  state: SandboxStampState;
  canSubmit: boolean;
  reason: string | null;
  providerId: string | null;
  uuid: string | null;
  issuedAt: string | null;
}

export interface SandboxStampEntry {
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
