import { captureDate } from '../../../../general-data/company/domain/capture-period.js';
import { queryEffectiveCompany } from '../../../../general-data/company/infrastructure/datasources/effective-company-query.js';
import { queryEffectiveCatalog } from '../../../../general-data/catalogs/infrastructure/datasources/effective-catalog-query.js';
import { queryEffectiveMovementTypes } from '../../../../general-data/movement-types/infrastructure/datasources/effective-movement-query.js';
import type { RowDataPacket } from 'mysql2/promise';
import { env } from '../../../../../config/env.js';
import { readHistory, usePostgresHistory } from '../../../../../shared/infrastructure/datasources/omnis-history/read-history.js';
import type { InventoryAdjustmentCapture } from '../../domain/repositories/inventory-adjustments-repository.js';
import type { AdjustmentLayer } from './inventory-adjustment-layers.js';

export interface AdjustmentProduct {
  id: number;
  code: string;
  description: string;
  unit: string;
  cost: number;
  transferCost: number;
  active: boolean;
  simple: boolean;
  peps?: boolean;
  layerCost?: number;
  adValorem?: number;
  customsEntry?: string;
  customsOffice?: string;
  importDate?: string | null;
  incompatibility?: string;
  legacyOnHand: number;
  legacyAssigned: number;
}

type References = Omit<InventoryAdjustmentCapture, 'writable'>;

const company = 1;
const warehouseScope = env.PURCHASE_ORDER_WAREHOUSES ?? ['01', '11', '12', '13'];
const localDate = new Intl.DateTimeFormat('sv-SE', { dateStyle: 'short', timeZone: 'America/Mexico_City' });

export const mexicoGlobalPepsCondition = `c.CIANOCOSTOS=0 AND SUBSTRING(c.CIACOMPORTA,24,1)='1'
  AND SUBSTRING(c.CIACOMPORTA,46,1)='0' AND SUBSTRING(c.CIACOMPORTA,51,1)='1'
  AND SUBSTRING(c.CIACOMPORTA,67,1)='0' AND SUBSTRING(c.CIACOMPORTA,75,1)='0'
  AND SUBSTRING(c.CIACOMPORTA,22,1)='1' AND SUBSTRING(c.CIACOMPORTA,45,1)='1'
  AND SUBSTRING(c.CIACOMPORTA,94,1)='0'`;

export class MysqlInventoryAdjustmentReferences {
  async capture(): Promise<References> {
    // EI/SI de EINV#3 y TR de EINV#17/401–402. Se habilita el TR ordinario de un folio de TUVANSA.
    const [[settings], [types], [warehouses]] = await Promise.all([
      queryEffectiveCompany<(RowDataPacket & { warehouse: string; supportsTransfer: number; automaticPeps: number; captureFrom: string | null; captureUntil: string | null })[]>(
        `SELECT CIAALM AS warehouse,(CIANOCOSTOS=0 AND SUBSTRING(CIACOMPORTA,42,1)='1'
           AND SUBSTRING(CIACOMPORTA,45,1)='1' AND SUBSTRING(CIACOMPORTA,75,1)='0'
           AND SUBSTRING(CIACOMPORTA,94,1)='0') AS "supportsTransfer",
           (${mexicoGlobalPepsCondition}) AS "automaticPeps",
           NULLIF(c.CIAFI,'1900-12-31') AS "captureFrom",
           NULLIF(c.CIAFFU,'1900-12-31') AS "captureUntil"
         FROM {{FCIA!}} c
         WHERE CIASEQ=? AND CIAALIAS='TUVANSA' AND SUBSTRING(CIACOMPORTA,37,1)='1' LIMIT 1`, [company], true,
      ),
      queryEffectiveMovementTypes<(RowDataPacket & References['types'][number])[]>(
        `SELECT TICLA AS code,TIDESCR AS name,CASE WHEN TICLA='TR' THEN 0 ELSE TIAFINV END AS sign FROM {{FTIPMV}} mt
         WHERE ((TICLA='EI' AND TIAFINV=1) OR (TICLA='SI' AND TIAFINV=-1) OR (TICLA='TR' AND TIAFINV=1 AND TIFISCAL=0))
           AND TIMODULO=2 AND TIMULTICIA IN (0,?) AND TIAFCXC=0 AND TIAFVTS=0 AND TIAFBCS=0 AND TITRASPASOS=0
         ORDER BY TICLA, TIMULTICIA DESC, TISEQ`, [company], { company, modules: [2], codes: ['EI', 'SI', 'TR'] }, true,
      ),
      queryEffectiveCatalog<(RowDataPacket & References['warehouses'][number])[]>(
        `SELECT CATALM AS code, CATDESCR AS name FROM {{FALMCAT}}
         WHERE TRIM(CATTIPO)='' AND CATMULTICIA=? AND TRIM(CATALM)<>'' ORDER BY CATALM,CATSEQ`, [company], undefined, true,
      ),
    ]);
    const companySettings = settings[0];
    const capturePeriod = { start: companySettings?.captureFrom ?? null, end: companySettings?.captureUntil ?? null };
    const validWarehouses = warehouses.filter((row, index) => warehouseScope.includes(row.code)
      && warehouses.findIndex(({ code }) => code === row.code) === index).map(({ code, name }) => ({ code, name }));
    const validTypes = types.filter((row, index) => types.findIndex(({ code }) => code === row.code) === index
      && (row.code !== 'TR' || (companySettings?.supportsTransfer && validWarehouses.length > 1)))
      .map(({ code, name, sign }) => ({ code, name, sign: Number(sign) as References['types'][number]['sign'] }));
    const reason = !companySettings || !validTypes.length
      ? 'La configuración de entradas y salidas de inventario de TUVANSA no está disponible.'
      : validWarehouses.length ? null : 'No hay un almacén disponible para la captura.';
    return {
      reason,
      automaticPeps: Boolean(companySettings?.automaticPeps),
      defaultDate: captureDate(localDate.format(), capturePeriod),
      capturePeriod,
      defaultWarehouse: validWarehouses.find(({ code }) => code === companySettings?.warehouse)?.code ?? validWarehouses[0]?.code ?? '',
      types: validTypes,
      warehouses: validWarehouses,
    };
  }

  async products(warehouse: string, ids: number[]): Promise<Map<number, AdjustmentProduct>> {
    if (!ids.length) return new Map();
    const rows = await readHistory<AdjustmentProduct>(
      `SELECT I.ISEQ AS id, I.ICOD AS code, I.IDESCR AS description, I.IUM AS unit,
         I.ILISTA5+I.IADVALOREM AS cost,I.ILISTA4+I.IADVALOREM AS "transferCost",
         I.ILISTA5 AS "layerCost",I.IADVALOREM AS "adValorem",
         TRIM(I.IPEDIMENTO) AS "customsEntry",TRIM(I.IADUANA) AS "customsOffice",
         NULLIF(${usePostgresHistory() ? 'I.IFECHAIMPORT' : "DATE_FORMAT(I.IFECHAIMPORT,'%Y-%m-%d')"},'1900-12-31') AS "importDate",
         (I.IBAJA IS NULL OR I.IBAJA<'1901-01-01') AND I.IINACTIVO=0 AS active,
         I.INOCAPAS=1 AND I.IPORCARANC=0 AND I.ICT=0 AND I.ICONTROLPZAS=0 AND I.ITIPO IN (0,1,3) AS simple,
         I.INOCAPAS<>1 AND I.IPORCARANC=0 AND I.ICT=0 AND I.ICONTROLPZAS=0 AND I.ITIPO IN (0,1,3) AS peps,
         COALESCE(SUM(A.ALMCANT),0) AS "legacyOnHand", COALESCE(SUM(A.ALMASIGNADO),0) AS "legacyAssigned"
       FROM FINV I LEFT JOIN FALM A ON A.ISEQ=I.ISEQ AND A.ALMNUM=?
       WHERE I.ISEQ IN (${ids.map(() => '?').join(',')})
       GROUP BY I.ISEQ,I.ICOD,I.IDESCR,I.IUM,I.ILISTA5,I.ILISTA4,I.IADVALOREM,I.IBAJA,I.IINACTIVO,
         I.INOCAPAS,I.IPORCARANC,I.ICT,I.ICONTROLPZAS,I.ITIPO,I.IPEDIMENTO,I.IADUANA,I.IFECHAIMPORT`, [warehouse, ...ids],
    );
    return new Map(rows.map((row) => [Number(row.id), {
      ...row, id: Number(row.id), cost: Number(row.cost), transferCost: Number(row.transferCost),
      layerCost: Number(row.layerCost), adValorem: Number(row.adValorem),
      active: Boolean(row.active), simple: Boolean(row.simple), peps: Boolean(row.peps),
      legacyOnHand: Number(row.legacyOnHand), legacyAssigned: Number(row.legacyAssigned),
    }]));
  }

  async layers(ids: number[]): Promise<AdjustmentLayer[]> {
    if (!ids.length) return [];
    const rows = await readHistory<AdjustmentLayer>(
      `SELECT LOSEQ AS id, L.ISEQ AS "productId", TRIM(LOALM) AS warehouse,
         NULLIF(${usePostgresHistory() ? 'LOFECHA' : "DATE_FORMAT(LOFECHA,'%Y-%m-%d')"},'1900-12-31') AS date, LOCANTINI AS initial, LOCANT AS available,
         LOCOSTO AS cost, LOCOSTOADV AS "adValorem", LODOC AS document, LOPEDIM AS "customsEntry",
         LOADUANA AS "customsOffice", NULLIF(${usePostgresHistory() ? 'LOCADUCIDAD' : "DATE_FORMAT(LOCADUCIDAD,'%Y-%m-%d')"},'1900-12-31') AS "expiresAt",
         LOLOTE AS lot, LONUM AS number, LOLOCALIZ AS location,
         CASE WHEN TRIM(SUBSTRING(LOKEY,14,4)) ${usePostgresHistory() ? '~' : 'REGEXP'} '^[0-9]+$' THEN CAST(SUBSTRING(LOKEY,14,4) AS ${usePostgresHistory() ? 'integer' : 'UNSIGNED'})
              ELSE 10000 END AS "layerOrder"
       FROM FLOTES L JOIN FINV I ON I.ISEQ=L.ISEQ AND LEFT(L.LOKEY,13)=RPAD(I.ICOD,13,' ')
       WHERE L.ISEQ IN (${ids.map(() => '?').join(',')})`, ids,
    );
    return rows.map((row) => ({
      ...row, id: Number(row.id), productId: Number(row.productId), initial: Number(row.initial),
      available: Number(row.available), cost: Number(row.cost), adValorem: Number(row.adValorem), layerOrder: Number(row.layerOrder),
    }));
  }

  async documentExists(number: string): Promise<boolean> {
    const rows = await readHistory('SELECT DSEQ FROM FDOC WHERE UPPER(TRIM(DNUM))=? LIMIT 1', [number.trim().toUpperCase()]);
    return rows.length > 0;
  }
}
