import { ApplicationError } from '../../../../../shared/domain/errors/application-error.js';
import { ConflictError } from '../../../../../shared/domain/errors/conflict-error.js';
import { NotFoundError } from '../../../../../shared/domain/errors/not-found-error.js';
import type {
  SandboxInvoiceStampStore, SandboxStampDraft, SandboxStampEntry, SandboxStampProvider, SandboxStampResult, SandboxStampReview, SandboxStampView,
} from '../../domain/datasources/sandbox-invoice-stamp.js';
import { invoiceFolioParts, isLocalSalesRemissionId, type InvoiceProps } from '../../domain/entities/invoice.js';

type SubmitResult = SandboxStampResult | { state: 'uncertain' | 'rejected'; reason: string };
const blank = { providerId: null, uuid: null, issuedAt: null };

const eligible = (invoice: InvoiceProps) => isLocalSalesRemissionId(invoice.id) && invoiceFolioParts(invoice.number) !== null
  && invoice.cfdStatus === '1' && !invoice.folio && !invoice.canceled;

function view(entry: SandboxStampEntry, enabled = true): SandboxStampView {
  const { state, provider, providerId, uuid, issuedAt, reason, canRetry } = entry;
  return {
    state: state === 'sending' && canRetry ? 'uncertain' : state,
    canSubmit: enabled && canRetry, provider, providerId, uuid, issuedAt, reason,
  };
}

export class SealSandboxInvoice {
  constructor(
    private readonly findInvoice: (id: number) => Promise<InvoiceProps | null>,
    private readonly draft: (invoice: InvoiceProps) => Promise<SandboxStampDraft | { reason: string }>,
    private readonly store: SandboxInvoiceStampStore,
    private readonly submit: (payload: unknown) => Promise<SubmitResult>,
    private readonly allowsInvoice: (invoice: InvoiceProps) => boolean = () => true,
    private readonly allowsArchive: (invoice: InvoiceProps) => boolean = allowsInvoice,
    private readonly providerFor: (invoice: InvoiceProps) => SandboxStampProvider = () => 'facturama',
  ) {}

  async inspect(invoice: InvoiceProps): Promise<SandboxStampView | undefined> {
    if (!eligible(invoice)) return undefined;
    const enabled = this.allowsInvoice(invoice);
    if (!enabled && !this.allowsArchive(invoice)) return undefined;
    const saved = await this.store.find(invoice.id);
    if (saved) return view(saved, enabled && saved.provider === this.providerFor(invoice));
    if (!enabled) return undefined;
    const draft = await this.draft(invoice);
    const provider = this.providerFor(invoice);
    return 'reason' in draft
      ? { ...blank, provider, state: 'blocked', canSubmit: false, reason: draft.reason }
      : { ...blank, provider, state: 'ready', canSubmit: true, reason: null, preview: draft.preview };
  }

  private async invoice(id: number, allowed: (invoice: InvoiceProps) => boolean) {
    const invoice = await this.findInvoice(id);
    if (!invoice || !eligible(invoice) || !allowed(invoice)) throw new NotFoundError('Factura web');
    return invoice;
  }

  async execute(id: number, actor: string, review?: SandboxStampReview): Promise<SandboxStampView> {
    const invoice = await this.invoice(id, this.allowsInvoice);
    const old = await this.store.find(id);
    if (old?.state === 'stamped' || old?.state === 'rejected') return view(old);
    if (old && old.provider !== this.providerFor(invoice)) {
      throw new ConflictError('Consulta el envío con el proveedor de timbrado original.', 'SANDBOX_STAMP_PROVIDER_CHANGED');
    }
    let body: object | null = null;
    if (!old) {
      if (!review) throw new ApplicationError('Revisa los datos y elige el Uso de CFDI.', 'SANDBOX_STAMP_REVIEW_REQUIRED', 422);
      const draft = await this.draft(invoice);
      if ('reason' in draft) throw new ApplicationError(draft.reason, 'SANDBOX_STAMP_INVALID', 422);
      if (review.expectedVersion !== draft.preview.version) {
        throw new ConflictError('Los datos cambiaron. Revisa la vista previa actualizada antes de timbrar.', 'SANDBOX_STAMP_CHANGED');
      }
      if (!draft.preview.cfdiUses.some(use => use.code === review.cfdiUse)) {
        throw new ApplicationError('El Uso de CFDI es incompatible con el régimen fiscal del cliente.', 'SANDBOX_STAMP_USE_INVALID', 422);
      }
      body = draft.request(review.cfdiUse);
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
    const { number } = await this.invoice(id, invoice => this.allowsInvoice(invoice) || this.allowsArchive(invoice));
    const xml = await this.store.xml(id);
    if (!xml) throw new NotFoundError('XML timbrado de prueba');
    return { number, xml };
  }
}
