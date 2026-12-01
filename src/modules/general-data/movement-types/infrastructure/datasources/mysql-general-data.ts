import { readHistory } from '../../../../../shared/infrastructure/datasources/omnis-history/read-history.js';
import {
  mexicoCompany, movementDefaults, type MovementSettings, type MovementType, type NativeGeneralData,
} from '../../domain/movement-type.js';

export const movementColumns = {
  description: 'TIDESCR', number: 'TINUM', numberWidth: 'TICEROS', seriesLength: 'TISERLEN',
  vat: 'TIIVA0', borderVat: 'TIIVA1', exportVat: 'TIIVA2', vatWithholding: 'TIRETIVA', incomeWithholding: 'TIRETISR',
  receivablesEffect: 'TIAFCXC', inventoryEffect: 'TIAFINV', agentEffect: 'TIAFAGT', salesEffect: 'TIAFVTS',
  bankEffect: 'TIAFBCS', termEffect: 'TIAFPZO', warehouse: 'TIALM', sequenceType: 'TIAFECTA',
  convertTo: 'TICONVERTIR', franchiseConvertTo: 'TICONVERTIRFRANQ', businessConvertTo: 'TICONVERTIRNEG',
  groupConvertTo: 'TICONVERTIRFRANG', cfd: 'TIFISCAL', acceptsTransfers: 'TITRASPASOS', webReservation: 'TIAPARTAWEB',
  accountMode: 'TICONTA', account: 'TICUENTA', format: 'TIREPNAME', printerName: 'TIPRINTERNAME', adHoc: 'TIADHOC', noPadding: 'TIPRELLENO',
  copies: 'TICOPIAS', length: 'TILARGO', spacing: 'TILARGO2', topMargin: 'TIMARGENSUP', bottomMargin: 'TIMARGENINF',
  beforeText: 'TICHR1', afterText: 'TICHR2', title1: 'TICOML1', title2: 'TICOML2', title3: 'TICOML3',
  title4: 'TICOML4', title5: 'TICOML5', text1: 'TITEXTO1', text2: 'TITEXTO2', users: 'TIUSUARIOS',
} as const satisfies Record<keyof MovementSettings, string>;

const settingKeys = Object.keys(movementColumns) as Array<keyof MovementSettings>;

function settingsFromRow(row: Record<string, unknown>): MovementSettings {
  return Object.fromEntries(settingKeys.map(key => {
    const fallback = movementDefaults[key];
    const value: unknown = row[movementColumns[key]] ?? fallback;
    return [key, typeof fallback === 'string' ? String(value).trimEnd()
      : typeof fallback === 'boolean' ? Number(value) !== 0 : Number(value)];
  })) as MovementSettings;
}

export const mysqlGeneralData: NativeGeneralData = {
  async types() {
    // Derivada. TISEQ identifica de manera estable incluso claves en blanco o repetidas históricamente.
    const rows = await readHistory<Record<string, unknown>>(
      `SELECT TISEQ AS id, TIMULTICIA AS company, TIMODULO AS module, TRIM(TICLA) AS code,
        TIAVISO AS "lastFolio", ${Object.values(movementColumns).map(column => column + ' AS "' + column + '"').join(',')}
       FROM FTIPMV WHERE TIMULTICIA IN (0,?)`, [mexicoCompany]);
    return rows.map((row): MovementType => ({
      id: Number(row.id), company: Number(row.company), module: Number(row.module), code: String(row.code ?? ''),
      lastFolio: Number(row.lastFolio ?? 0), revision: 0, updatedAt: null, updatedBy: null, settings: settingsFromRow(row),
    }));
  },
};
