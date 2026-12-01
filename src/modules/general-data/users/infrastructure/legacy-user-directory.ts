import { companyPermissionLabels } from '../../company/domain/company-settings.js';
import { catalogPermissionKeys } from '../../catalogs/domain/catalog.js';
import { behaviorPermission } from '../../behaviors/domain/behavior.js';
import { readHistory } from '../../../../shared/infrastructure/datasources/omnis-history/read-history.js';
import {
  accessGroups, duplicatePolicyLiabilityPermission, invoiceTransferPermission, salesOrderPermission,
  type LegacyUserDirectory, type NativePermission, type NativeUser, type NativeUserDetails,
} from '../domain/user-directory.js';

const userColumns = `USRSEQ AS "legacyId", TRIM(USRCOD) AS "identification", TRIM(USRNAME) AS "name",
  USRGROUP AS "group", USRMULTICIA=0 AS "shared", USRBAJA='1900-12-31' AS "active"`;
const userDetails = `USRSTATUS=1 AS "mailPending", USRCIA AS "company", USRDEPTO AS "department", USRMULTICIA AS "multiCompany", NULLIF(TRIM(USROBS),'') AS "notes",
  USRNOCOSTOS AS "hideCosts", USRNOSALDOS AS "hideBalances", USRSOLOEL AS "ownCustomersOnly",
  NULLIF(TRIM(USRPAR),'') AS "parameter", NULLIF(USRES,0) AS "classifier",
  NULLIF(TRIM(USRPRINTERNAME),'') AS "printer", NULLIF(USRSIPETIQ,0) AS "labelPrinter",
  NULLIF(TRIM(USRPROVS),'') AS "supplierClassifiers", NULLIF(USRFI,'1900-12-31') AS "captureFrom",
  NULLIF(USRFF,'1900-12-31') AS "captureUntil", NULLIF(TRIM(USRTDA),'') AS "store",
  NULLIF(TRIM(USRNOMINA),'') AS "payrollNumber", NULLIF(TRIM(USRPUESTO),'') AS "position"`;
const nativeUsers = `FROM FUSERS
  WHERE USRSEQ>0 AND USRMULTICIA IN (0,1)
    AND EXISTS (SELECT 1 FROM FCIA WHERE CIASEQ=1 AND CIAALIAS='TUVANSA')`;

function nativeUser(row: NativeUser): NativeUser {
  return { legacyId: Number(row.legacyId), identification: row.identification, name: row.name,
    group: Number(row.group), active: Boolean(row.active), shared: Boolean(row.shared) };
}

type DetailRow = Omit<NativeUserDetails, 'hideCosts' | 'hideBalances' | 'ownCustomersOnly' | 'mailPending'> & {
  mailPending: boolean | number | string | null; hideCosts: number | string | null;
  hideBalances: number | string | null; ownCustomersOnly: number | string | null;
};

const flag = (value: boolean | number | string | null) => value === null ? null : Number(value) !== 0;
const number = (value: number | null) => value === null ? null : Number(value);

export const legacyUserDirectory: LegacyUserDirectory = {
  async users() {
    const rows = await readHistory<NativeUser>(`SELECT ${userColumns} ${nativeUsers}`);
    return rows.map(nativeUser);
  },
  async user(id, includeDetails = false) {
    const [row] = await readHistory<NativeUser & DetailRow>(
      `SELECT ${userColumns}${includeDetails ? `, ${userDetails}` : ''} ${nativeUsers} AND USRSEQ=? LIMIT 1`, [id]);
    if (!row) return undefined;
    const user = nativeUser(row);
    if (!includeDetails) return user;
    return {
      ...user,
      details: {
        mailPending: flag(row.mailPending),
        company: number(row.company), department: number(row.department), multiCompany: number(row.multiCompany), notes: row.notes,
        hideCosts: flag(row.hideCosts), hideBalances: flag(row.hideBalances), ownCustomersOnly: flag(row.ownCustomersOnly),
        parameter: row.parameter, classifier: number(row.classifier ?? null), printer: row.printer,
        labelPrinter: number(row.labelPrinter), supplierClassifiers: row.supplierClassifiers,
        captureFrom: row.captureFrom, captureUntil: row.captureUntil, store: row.store, payrollNumber: row.payrollNumber, position: row.position,
      },
    };
  },
  async permissions(group, keys) {
    if (!accessGroups.includes(group) || keys?.length === 0) return [];
    const filter = keys ? `AND HKEY IN (${keys.map(() => '?').join(',')})` : '';
    const rows = await readHistory<NativePermission>(
      `SELECT TRIM(HKEY) AS "key", COALESCE(NULLIF(TRIM(HWIZARDDESCR),''),NULLIF(TRIM(HHELP2),''),TRIM(HKEY)) AS "label",
        COALESCE(TRIM(HMODULO),'') AS "module", HUSER${group}<>0 AS "allowed",
        COALESCE(TRIM(HVALIDACLAVE),'')<>'' AS "requiresSupervisor"
       FROM FHELP WHERE TRIM(HKEY)<>''
         AND EXISTS (SELECT 1 FROM FCIA WHERE CIASEQ=1 AND CIAALIAS='TUVANSA' AND SUBSTRING(CIACOMPORTA,39,1)='1')
         ${filter} ORDER BY HSEQ`, keys ?? []);
    const permissions = new Map<string, NativePermission>();
    for (const row of rows) {
      if (!permissions.has(row.key)) permissions.set(row.key, {
        key: row.key, label: row.label, module: row.module || (row.key === salesOrderPermission ? 'Pedidos' : ''),
        allowed: Boolean(row.allowed), requiresSupervisor: Boolean(row.requiresSupervisor),
      });
    }
    if ((!keys || keys.includes(duplicatePolicyLiabilityPermission)) && !permissions.has(duplicatePolicyLiabilityPermission)) {
      permissions.set(duplicatePolicyLiabilityPermission, {
        key: duplicatePolicyLiabilityPermission, label: 'Duplicar pasivo', module: 'Contabilidad',
        allowed: false, requiresSupervisor: false,
      });
    }
    if ((!keys || keys.includes(invoiceTransferPermission)) && !permissions.has(invoiceTransferPermission)) {
      permissions.set(invoiceTransferPermission, {
        key: invoiceTransferPermission, label: 'Traspaso', module: 'Facturación', allowed: false, requiresSupervisor: false,
      });
    }
    for (const [key, label] of Object.entries(companyPermissionLabels)) {
      if ((!keys || keys.includes(key)) && !permissions.has(key)) {
        permissions.set(key, { key, label, module: 'Datos Generales', allowed: false, requiresSupervisor: false });
      }
    }
    for (const key of catalogPermissionKeys) {
      if ((!keys || keys.includes(key)) && !permissions.has(key)) {
        permissions.set(key, { key, label: key, module: 'Datos Generales', allowed: false, requiresSupervisor: false });
      }
    }
    if ((!keys || keys.includes(behaviorPermission)) && !permissions.has(behaviorPermission)) {
      permissions.set(behaviorPermission, {
        key: behaviorPermission, label: 'Comportamientos', module: 'Datos Generales',
        allowed: false, requiresSupervisor: false,
      });
    }
    return [...permissions.values()];
  },
};
