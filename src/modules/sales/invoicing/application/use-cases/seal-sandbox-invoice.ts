import { ApplicationError } from '../../../../../shared/domain/errors/application-error.js';
import { ConflictError } from '../../../../../shared/domain/errors/conflict-error.js';
import { NotFoundError } from '../../../../../shared/domain/errors/not-found-error.js';
import type {
  SandboxInvoiceStampStore, SandboxStampEntry, SandboxStampResult, SandboxStampView,
} from '../../domain/datasources/sandbox-invoice-stamp.js';
import { invoiceFolioParts, isLocalSalesRemissionId, type InvoiceProps } from '../../domain/entities/invoice.js';

type SubmitResult = SandboxStampResult | { state: 'uncertain' | 'rejected'; reason: string };
type Draft = { payload: object } | { reason: string };
const blank = { providerId: null, uuid: null, issuedAt: null };

const eligible = (invoice: InvoiceProps) => isLocalSalesRemissionId(invoice.id) && invoiceFolioParts(invoice.number) !== null
  && invoice.cfdStatus === '1' && !invoice.folio && !invoice.canceled;

function view(entry: SandboxStampEntry): SandboxStampView {
  const { state, providerId, uuid, issuedAt, reason, canRetry } = entry;
  return {
    state: state === 'sending' && canRetry ? 'uncertain' : state,
    canSubmit: canRetry, providerId, uuid, issuedAt, reason,
  };
}

export class SealSandboxInvoice {
  constructor(
    private readonly findInvoice: (id: number) => Promise<InvoiceProps | null>,
    private readonly draft: (invoice: InvoiceProps) => Promise<Draft>,
    private readonly store: SandboxInvoiceStampStore,
    private readonly submit: (payload: unknown) => Promise<SubmitResult>,
    private readonly allowsInvoice: (invoice: InvoiceProps) => boolean = () => true,
  ) {}

  async inspect(invoice: InvoiceProps): Promise<SandboxStampView | undefined> {
    if (!eligible(invoice) || !this.allowsInvoice(invoice)) return undefined;
    const saved = await this.store.find(invoice.id);
    if (saved) return view(saved);
    const draft = await this.draft(invoice);
    return 'reason' in draft
      ? { ...blank, state: 'blocked', canSubmit: false, reason: draft.reason }
      : { ...blank, state: 'ready', canSubmit: true, reason: null };
  }

  private async invoice(id: number) {
    const invoice = await this.findInvoice(id);
    if (!invoice || !eligible(invoice) || !this.allowsInvoice(invoice)) throw new NotFoundError('Factura web');
    return invoice;
  }

  async execute(id: number, actor: string): Promise<SandboxStampView> {
    const invoice = await this.invoice(id);
    const old = await this.store.find(id);
    if (old?.state === 'stamped' || old?.state === 'rejected') return view(old);
    let body: object | null = null;
    if (!old) {
      const draft = await this.draft(invoice);
      if ('reason' in draft) throw new ApplicationError(draft.reason, 'SANDBOX_STAMP_INVALID', 422);
      body = draft.payload;
    }
    const claim = await this.store.claim(id, actor, body);
    if (!claim) {
      const current = await this.store.find(id);
      if (current?.state === 'stamped' || current?.state === 'rejected') return view(current);
      throw new ConflictError('Ya hay un envío de timbrado en curso para esta factura.', 'SANDBOX_STAMP_IN_PROGRESS');
    }
    return view(await this.store.finish(id, claim.token, await this.submit(claim.payload)));
  }

  async download(id: number) {
    const { number } = await this.invoice(id);
    const xml = await this.store.xml(id);
    if (!xml) throw new NotFoundError('XML timbrado de prueba');
    return { number, xml };
  }
}
