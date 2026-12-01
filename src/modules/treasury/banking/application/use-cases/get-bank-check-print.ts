import { ApplicationError } from '../../../../../shared/domain/errors/application-error.js';
import { amountInWords } from '../../../../../shared/domain/format/amount-in-words.js';
import { bankCheckFormat, readBankCheckRow } from '../../domain/entities/bank-check-print.js';
import type { BankPanelOptions, BankPanelsRepository } from '../../domain/repositories/bank-panels-repository.js';

export class GetBankCheckPrint {
  constructor(private readonly panels: BankPanelsRepository) {}

  async execute(accountId: number, options: BankPanelOptions & { movementId: number }) {
    const panel = await this.panels.getPanel(accountId, 'reconciliation', options);
    if (!panel.available || panel.summary?.checkPrintFormat !== bankCheckFormat) {
      throw new ApplicationError('La cuenta no tiene habilitado el formato de cheque QSANMLIL.',
        'BANK_CHECK_PRINT_UNSUPPORTED_FORMAT', 422);
    }
    const row = (panel.items as Record<string, unknown>[]).find(({ movementId }) => movementId === options.movementId);
    const check = row && readBankCheckRow(row);
    if (!check) {
      throw new ApplicationError('Selecciona un cheque vigente de esta cuenta en Conciliar.',
        'BANK_CHECK_PRINT_UNAVAILABLE', 422);
    }

    const stored = typeof row?.checkWords === 'string' ? row.checkWords.trim() : '';
    const words = /^\S.* +\d{2}\/100$/.test(stored) ? stored : amountInWords(check.amount);
    const boundary = words.lastIndexOf(' ');
    const integer = words.slice(0, boundary).trimEnd().replace(/VEINTIUNO$/, 'VEINTIÚN').replace(/\bUNO$/, 'UN');
    const fraction = words.slice(boundary + 1);
    return {
      data: {
        ...check,
        format: bankCheckFormat,
        amountInWords: `***${integer} PESOS ${fraction} M.N.***`,
      },
    };
  }
}
