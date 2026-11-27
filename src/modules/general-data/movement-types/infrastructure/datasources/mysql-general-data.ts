import type { RowDataPacket } from 'mysql2/promise';
import { legacyMysqlPool } from '../../../../../shared/infrastructure/database/legacy-mysql-pool.js';
import {
  mexicoCompany, movementDefaults, type CompanyDetails, type MovementSettings, type MovementType, type NativeGeneralData,
} from '../../domain/movement-type.js';

export const movementColumns = {
  description: 'TIDESCR', number: 'TINUM', numberWidth: 'TICEROS', seriesLength: 'TISERLEN',
  vat: 'TIIVA0', borderVat: 'TIIVA1', exportVat: 'TIIVA2', vatWithholding: 'TIRETIVA', incomeWithholding: 'TIRETISR',
  receivablesEffect: 'TIAFCXC', inventoryEffect: 'TIAFINV', agentEffect: 'TIAFAGT', salesEffect: 'TIAFVTS',
  bankEffect: 'TIAFBCS', termEffect: 'TIAFPZO', warehouse: 'TIALM', sequenceType: 'TIAFECTA',
  convertTo: 'TICONVERTIR', franchiseConvertTo: 'TICONVERTIRFRANQ', businessConvertTo: 'TICONVERTIRNEG',
  groupConvertTo: 'TICONVERTIRFRANG', cfd: 'TIFISCAL', acceptsTransfers: 'TITRASPASOS', webReservation: 'TIAPARTAWEB',
  accountMode: 'TICONTA', account: 'TICUENTA', format: 'TIREPNAME', adHoc: 'TIADHOC', noPadding: 'TIPRELLENO',
  copies: 'TICOPIAS', length: 'TILARGO', spacing: 'TILARGO2', topMargin: 'TIMARGENSUP', bottomMargin: 'TIMARGENINF',
  beforeText: 'TICHR1', afterText: 'TICHR2', title1: 'TICOML1', title2: 'TICOML2', title3: 'TICOML3',
  title4: 'TICOML4', title5: 'TICOML5', text1: 'TITEXTO1', text2: 'TITEXTO2', users: 'TIUSUARIOS',
} as const satisfies Record<keyof MovementSettings, string>;

const settingKeys = Object.keys(movementColumns) as Array<keyof MovementSettings>;

function settingsFromRow(row: RowDataPacket): MovementSettings {
  return Object.fromEntries(settingKeys.map(key => {
    const fallback = movementDefaults[key];
    const value: unknown = row[movementColumns[key]] ?? fallback;
    return [key, typeof fallback === 'string' ? String(value).trimEnd()
      : typeof fallback === 'boolean' ? Number(value) !== 0 : Number(value)];
  })) as MovementSettings;
}

const configuredDate = (column: string) => `CASE WHEN ${column} > '1900-12-31' THEN CAST(${column} AS CHAR) ELSE NULL END`;

export const mysqlGeneralData: NativeGeneralData = {
  async company() {
    // Derivada. ECIA#1 usa CIAFI/CIAFFU para captura; el ejercicio web usa CIAFI/CIAFF.
    const [[row]] = await legacyMysqlPool.execute<Array<RowDataPacket & CompanyDetails>>(
      `SELECT TRIM(CIANAME) AS name, TRIM(CIAALIAS) AS alias, TRIM(CIAALM) AS warehouse,
        TRIM(CIAPDD1) AS currency, CIATASAIVA AS vatRate, ${configuredDate('CIAALTA')} AS createdAt,
        ${configuredDate('CIACIERRE')} AS lastClosedAt, ${configuredDate('CIAFI')} AS captureFrom,
        ${configuredDate('CIAFFU')} AS captureUntil, ${configuredDate('CIAFI')} AS fiscalFrom,
        ${configuredDate('CIAFF')} AS fiscalUntil, TRIM(CIATMFACT) AS invoiceType, TRIM(CIATMNC) AS creditNoteType
       FROM FCIA WHERE CIASEQ=? AND CIAALIAS='TUVANSA'`, [mexicoCompany]);
    return row ?? null;
  },
  async types() {
    // Derivada. TISEQ identifica de manera estable incluso claves en blanco o repetidas históricamente.
    const [rows] = await legacyMysqlPool.execute<RowDataPacket[]>(
      `SELECT TISEQ AS id, TIMULTICIA AS company, TIMODULO AS module, TRIM(TICLA) AS code,
        TIAVISO AS lastFolio, ${Object.values(movementColumns).join(',')}
       FROM FTIPMV WHERE TIMULTICIA IN (0,?)`, [mexicoCompany]);
    return rows.map((row): MovementType => ({
      id: Number(row.id), company: Number(row.company), module: Number(row.module), code: String(row.code ?? ''),
      lastFolio: Number(row.lastFolio ?? 0), revision: 0, updatedAt: null, updatedBy: null, settings: settingsFromRow(row),
    }));
  },
};
