import type { BankAccountProps } from './bank-account.js';
import { bankCanReconcile } from './bank-reconciliation.js';

export const bankCheckFormat = 'QSANMLIL';

export function hasBankCheckFormat(account: BankAccountProps) {
  return bankCanReconcile(account, 1) && account.control.format?.trim() === bankCheckFormat;
}

export function readBankCheckRow(row: Record<string, unknown>) {
  const { mode, reversal, reconciled, checkNumber, policyNumber, beneficiary, policyDate } = row;
  if ((mode !== undefined && mode !== 'check') || reversal || reconciled === 'X'
    || typeof checkNumber !== 'string' || !checkNumber.trim() || /^0+$/.test(checkNumber.trim())
    || typeof policyNumber !== 'string' || !policyNumber.trim()
    || typeof beneficiary !== 'string' || !beneficiary.trim()
    || typeof policyDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(policyDate) || policyDate <= '1900-12-31') {
    return null;
  }

  const charge = Number(row.charge);
  const credit = Number(row.credit);
  if (charge !== 0 || !(credit > 0)) return null;

  // QSANMLIL's visible amount is calculated from BAIMPORNEG.
  const cents = Math.round((credit + credit * Number.EPSILON) * 100);
  if (!Number.isSafeInteger(cents) || cents <= 0) return null;

  return {
    checkNumber: checkNumber.trim(),
    policyNumber: policyNumber.trim(),
    beneficiary: beneficiary.trim(),
    date: policyDate,
    amount: cents / 100,
  };
}
