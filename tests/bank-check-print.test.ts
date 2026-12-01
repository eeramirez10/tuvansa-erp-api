import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { GetBankCheckPrint } from '../src/modules/treasury/banking/application/use-cases/get-bank-check-print.js';
import { createBankingModule } from '../src/modules/treasury/banking/banking-module.js';
import type { BankPanelResponse, BankPanelsRepository } from '../src/modules/treasury/banking/domain/repositories/bank-panels-repository.js';
import { BankPanelsWithActionsDataSource } from '../src/modules/treasury/banking/infrastructure/datasources/bank-panels-with-actions-data-source.js';
import { ApplicationError } from '../src/shared/domain/errors/application-error.js';
import { errorHandler } from '../src/shared/infrastructure/http/error-handler.js';

const options = { movementId: 123, asOfDate: '2025-02-26', costCenter: '1' };
const movement = {
  movementId: 123, checkNumber: '0015630', policyNumber: '242502-0092',
  policyDate: '2025-02-26', beneficiary: 'BENEFICIARIO DE PRUEBA',
  charge: 0, credit: 7327.05, accountingType: 2, reconciled: '',
  checkWords: 'SIETE MIL TRESCIENTOS VEINTISIETE 05/100',
};

function testPanel(rows: unknown[], format = 'QSANMLIL') {
  const panel: BankPanelResponse = {
    button: 'Conciliar', section: 'actions', source: ['FBANMOV', 'FPOLIZA', 'FBENC'],
    available: true, readOnly: true, items: rows, summary: { checkPrintFormat: format },
  };
  const getPanel = vi.fn<BankPanelsRepository['getPanel']>().mockResolvedValue(panel);
  return { getPanel, handle: new GetBankCheckPrint({ getPanel }) };
}

describe('Conciliar check printing', () => {
  it('reads the selected check and uses its face amount and native words', async () => {
    const { handle, getPanel } = testPanel([
      { ...movement, movementId: 124, checkNumber: '204' }, movement,
    ]);
    await expect(handle.execute(6643, options)).resolves.toEqual({ data: {
      format: 'QSANMLIL', checkNumber: '0015630', policyNumber: '242502-0092',
      beneficiary: 'BENEFICIARIO DE PRUEBA', date: '2025-02-26', amount: 7327.05,
      amountInWords: '***SIETE MIL TRESCIENTOS VEINTISIETE PESOS 05/100 M.N.***',
    } });
    expect(getPanel).toHaveBeenCalledWith(6643, 'reconciliation', options);
  });

  it('derives the words for a PostgreSQL check without a stored legend', async () => {
    const { handle } = testPanel([{ ...movement, mode: 'check', credit: 121.14, checkWords: undefined }]);
    await expect(handle.execute(6643, options)).resolves.toMatchObject({ data: {
      amount: 121.14, amountInWords: '***CIENTO VEINTIÚN PESOS 14/100 M.N.***',
    } });
  });

  it.each([
    { movementId: 345 },
    { charge: 7327.05, credit: 0 },
    { credit: 0 },
    { reconciled: 'X' },
    { reversal: { id: 123 } },
    { checkNumber: '000000' },
    { mode: 'transfer' },
  ])('rejects a movement that no longer identifies a live check: %j', async (changed) => {
    const { handle } = testPanel([{ ...movement, ...changed }]);
    await expect(handle.execute(6643, options)).rejects.toMatchObject({ code: 'BANK_CHECK_PRINT_UNAVAILABLE' });
  });

  it('rejects accounts using another layout', async () => {
    const { handle } = testPanel([movement], 'OTRO');
    await expect(handle.execute(6643, options)).rejects.toMatchObject({ code: 'BANK_CHECK_PRINT_UNSUPPORTED_FORMAT' });
  });

  it('requires permission before looking up the specified account and movement on the GET route', async () => {
    const { getPanel } = testPanel([movement]);
    const read = vi.spyOn(BankPanelsWithActionsDataSource.prototype, 'getPanel').mockImplementation(getPanel);
    const route = '/bank-accounts/6643/actions/reconciliation/check-print?movementId=123';
    try {
      const denied = express().use('/bank-accounts', createBankingModule((_req, _res, next) => {
        next(new ApplicationError('Permiso requerido', 'BANK_CHECK_PRINT_FORBIDDEN', 403));
      })).use(errorHandler);
      expect((await request(denied).get(route)).status).toBe(403);
      expect(read).not.toHaveBeenCalled();

      const allowed = express().use('/bank-accounts', createBankingModule((_req, _res, next) => next())).use(errorHandler);
      const response = await request(allowed).get(route);
      expect(response.status).toBe(200);
      expect(response.body.data.checkNumber).toBe('0015630');
      expect(read).toHaveBeenCalledWith(6643, 'reconciliation', expect.objectContaining({ movementId: 123 }));
    } finally {
      read.mockRestore();
    }
  });
});
