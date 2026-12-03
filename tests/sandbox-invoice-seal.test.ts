import { createHash } from 'node:crypto';
import { PGlite } from '@electric-sql/pglite';
import { expect, it, vi } from 'vitest';
import { SealSandboxInvoice } from '../src/modules/sales/invoicing/application/use-cases/seal-sandbox-invoice.js';
import type { SandboxStampResult } from '../src/modules/sales/invoicing/domain/datasources/sandbox-invoice-stamp.js';
import type { InvoiceProps } from '../src/modules/sales/invoicing/domain/entities/invoice.js';
import { PostgresInvoiceSandboxStamps } from '../src/modules/sales/invoicing/infrastructure/datasources/postgres-invoice-sandbox-stamps.js';

it('persists the request before sending, keeps it on retry, and archives exactly one XML', async () => {
  const db = new PGlite();
  try {
    await db.exec('CREATE SCHEMA tuvansa; CREATE TABLE tuvansa.sales_ticket_conversions (remission_id bigint PRIMARY KEY); INSERT INTO tuvansa.sales_ticket_conversions VALUES (7100000000000)');
    const store = new PostgresInvoiceSandboxStamps(async () => ({
      async query<T extends object>(sql: string, values?: unknown[]) {
        if (values?.length) return db.query<T>(sql, values);
        return { rows: ((await db.exec(sql)).at(-1)?.rows ?? []) as T[] };
      },
      release() {},
    }));
    const invoice = { id: 7100000000000, number: 'FEW00000001', movementType: 'FA', cfdStatus: '1', folio: '', canceled: false } as InvoiceProps;
    const review = { expectedVersion: 'a'.repeat(64), cfdiUse: 'G01' };
    const draft = vi.fn(async () => ({
      preview: { version: review.expectedVersion, cfdiUses: [{ code: 'G01', label: 'Adquisición de mercancías' }],
        receiver: { name: 'QA', taxId: 'URE180429TM6', postalCode: '86991', fiscalRegime: '601' }, items: [] },
      request: () => ({ Date: '2026-12-02T10:23:50', Folio: '00000001' }),
    }));
    const xml = Buffer.from('<CFDI />');
    const stamped: SandboxStampResult = { id: 'testId', uuid: '0011aa22-bb33-4cc4-8dd5-ee667788ff90', xml, certifierRfc: null, recovered: true };
    let confirmSend!: () => void;
    const firstSending = new Promise<void>(resolve => { confirmSend = resolve; });
    let loseResponse!: () => void;
    const interrupted = new Promise<void>(resolve => { loseResponse = resolve; });
    let attempts = 0;
    const submit = vi.fn(async (payload: unknown) => {
      expect(payload).toEqual({ Date: '2026-12-02T10:23:50', Folio: '00000001' });
      expect(await store.find(invoice.id)).toMatchObject({ state: 'sending', canRetry: false });
      if (++attempts === 1) {
        confirmSend();
        await interrupted;
        return { state: 'uncertain' as const, reason: 'Timeout de prueba' };
      }
      return stamped;
    });
    const seal = new SealSandboxInvoice(async () => invoice, draft, store, submit);
    await expect(seal.execute(invoice.id, 'seller')).rejects.toMatchObject({ code: 'SANDBOX_STAMP_REVIEW_REQUIRED' });
    await expect(seal.execute(invoice.id, 'seller', { ...review, expectedVersion: 'b'.repeat(64) }))
      .rejects.toMatchObject({ code: 'SANDBOX_STAMP_CHANGED' });
    await expect(seal.execute(invoice.id, 'seller', { ...review, cfdiUse: 'D01' }))
      .rejects.toMatchObject({ code: 'SANDBOX_STAMP_USE_INVALID' });
    expect(await store.find(invoice.id)).toBeNull();
    expect(submit).not.toHaveBeenCalled();
    draft.mockClear();
    const send = seal.execute(invoice.id, 'seller', review);
    await Promise.race([firstSending, send]);
    await expect(seal.execute(invoice.id, 'other-user')).rejects.toMatchObject({ code: 'SANDBOX_STAMP_IN_PROGRESS' });
    loseResponse();
    await expect(send).resolves.toMatchObject({ state: 'uncertain', canSubmit: true });
    const switched = new SealSandboxInvoice(async () => invoice, draft, store, submit,
      () => true, () => true, () => 'factura-digital');
    await expect(switched.inspect(invoice)).resolves.toMatchObject({
      provider: 'facturama', state: 'uncertain', canSubmit: false,
    });
    await expect(switched.execute(invoice.id, 'other-user')).rejects.toMatchObject({ code: 'SANDBOX_STAMP_PROVIDER_CHANGED' });
    await expect(seal.execute(invoice.id, 'other-user')).resolves.toMatchObject({
      state: 'stamped', uuid: stamped.uuid, providerId: stamped.id, canSubmit: false,
    });
    await expect(seal.execute(invoice.id, 'seller')).resolves.toMatchObject({ uuid: stamped.uuid });
    expect(draft).toHaveBeenCalledTimes(1);
    expect(submit).toHaveBeenCalledTimes(2);
    await expect(seal.download(invoice.id)).resolves.toEqual({ xml, number: invoice.number });
    const restricted = new SealSandboxInvoice(async () => invoice, draft, store, submit,
      entry => entry.number === 'FQ000001' && entry.movementType === 'FQ');
    await expect(restricted.inspect(invoice)).resolves.toBeUndefined();
    await expect(restricted.execute(invoice.id, 'seller')).rejects.toMatchObject({ statusCode: 404 });
    await expect(restricted.download(invoice.id)).rejects.toMatchObject({ statusCode: 404 });
    const archive = new SealSandboxInvoice(async () => invoice, draft, store, submit, () => false, () => true);
    await expect(archive.inspect(invoice)).resolves.toMatchObject({ state: 'stamped', uuid: stamped.uuid, canSubmit: false });
    await expect(archive.download(invoice.id)).resolves.toEqual({ xml, number: invoice.number });
    await expect(archive.execute(invoice.id, 'seller', review)).rejects.toMatchObject({ statusCode: 404 });
    expect(submit).toHaveBeenCalledTimes(2);
    expect((await db.query('SELECT attempts, actor, last_actor, sha256 FROM tuvansa.sales_facturama_sandbox_stamps')).rows)
      .toEqual([{ attempts: 2, actor: 'seller', last_actor: 'other-user', sha256: createHash('sha256').update(xml).digest('hex') }]);
  } finally { await db.close(); }
}, 15_000);
