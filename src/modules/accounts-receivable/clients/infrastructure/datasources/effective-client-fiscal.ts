import { readHistory } from '../../../../../shared/infrastructure/datasources/omnis-history/read-history.js';
import type { FiscalValues } from '../../domain/entities/client-fiscal.js';
import { clientCatalogRecord } from './postgres-client-catalog.js';

export interface EffectiveClientFiscal {
  values: FiscalValues;
  active: boolean;
}

function normalize(value: string | null | undefined) {
  return (value ?? '').trim().replace(/\s+/g, ' ');
}

export async function readEffectiveClientFiscal(clientId: number): Promise<EffectiveClientFiscal | null> {
  // Derivada. Apply the client catalog corrections before preparing the CFDI or verifying its recipient.
  const [[legacy], catalog] = await Promise.all([
    readHistory<{ rfc: string | null; name: string | null; zip: string | null; regime: string | null; active: number }>(
      "SELECT CLIRFC AS rfc, CLINOM AS name, CLICP AS zip, CLIREGIMEN AS regime, (CLIBAJA='1900-12-31') AS active FROM FCLI WHERE CLISEQ=?",
      [clientId],
    ),
    clientCatalogRecord(clientId),
  ]);
  if (catalog?.deleted || (!legacy && !catalog)) return null;
  const active = catalog?.blocked === null || catalog?.blocked === undefined
    ? legacy ? Number(legacy.active) === 1 : catalog!.document.isActive
    : !catalog.blocked;
  return {
    active,
    values: {
      taxId: normalize(catalog?.changes.taxId ?? legacy?.rfc ?? catalog?.document.fiscal.taxId).toUpperCase(),
      name: normalize(catalog?.changes.name ?? legacy?.name ?? catalog?.document.name),
      postalCode: normalize(catalog?.changes.postalCode ?? legacy?.zip ?? catalog?.document.address.postalCode),
      fiscalRegime: normalize(legacy?.regime),
    },
  };
}
