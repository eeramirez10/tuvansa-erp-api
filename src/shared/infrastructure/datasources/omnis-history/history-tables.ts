export const historySchema = 'omnis_history';
export const incomingHistorySchema = 'omnis_history_incoming';

// These tables cover current ERP reads and the relationships needed to reconcile
// documents, auxiliary ledgers, warehouse stock, lots and fiscal metadata.
export const historyDomains = {
  access: ['fcia', 'fusers', 'fhelp'],
  catalogs: ['falmcat', 'ffam', 'funidad', 'fag', 'fimp', 'fpostal', 'fsucursales', 'ftipmv', 'fyg'],
  receivables: ['fcli', 'fax', 'fvanu', 'fvanu2', 'fvsucursal', 'fdesctos'],
  payables: ['fprv', 'fcontactos', 'feventos', 'fdopag'],
  documents: ['fpenc', 'fplin', 'fdoc', 'faxinv', 'fcoment', 'fnumeros', 'fpedimento', 'fedi', 'ftikets'],
  inventories: ['finv', 'finv2', 'falm', 'flotes', 'fcajas', 'fcanu2', 'fskus', 'falternos', 'fens'],
  treasury: ['fbenc', 'fccbenc', 'fbanmov', 'fpoliza', 'fcuentas'],
  fiscal: ['fxml'],
  reports: ['fpruebas'],
} as const;

export const historyTables = Object.values(historyDomains).flat();

const exclusions: Readonly<Record<string, readonly string[]>> = {
  fcia: ['ciaclave', 'ciaclave2000', 'ciaclavet', 'ciakey'],
  fusers: ['usrpasw', 'usrlastaspaswords', 'usrpswpos', 'usrextkey'],
  fcli: ['cliclave'],
  fprv: ['prvpasword'],
  fcontactos: ['contpassword'],
  falmcat: ['cattokenmp', 'cattokenap', 'catptpsw'],
};

export const importColumn = (table: string, column: string) =>
  !exclusions[table]?.includes(column.toLowerCase());

export const fygKeys = [
  'PARAMS_ESPECIALES', '>TabLimVolFamCom', 'TITULOS_ESPECIFIC_INV', 'REGIMENES_DE_CAPITAL',
  'ABITITPAR2', 'ABITITFAM1',
  ...Array.from('ABCDEF', suffix => 'PCL_Z201_BI' + suffix),
];

export const historyTotals: Readonly<Record<string, readonly string[]>> = {
  fpenc: ['pecant', 'pepzas'],
  fdoc: ['dcant', 'dpzas'],
  fax: ['acant'],
  faxinv: ['aicant'],
  finv: ['istkact', 'istkant', 'istkpzs'],
  falm: ['almcant'],
  flotes: ['locant'],
  fbenc: ['bsaldor1', 'bsaldob1', 'bsaldotr1'],
  fbanmov: ['baimpor', 'baimporneg'],
  fxml: ['xmlimporte'],
};
