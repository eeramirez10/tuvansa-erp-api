import type { CatalogField, CatalogKind } from './catalog.js';

const text = (key: string, label: string, section: string, maxLength: number, type: 'text' | 'textarea' = 'text'): CatalogField =>
  ({ key, label, section, type, maxLength });
const number = (key: string, label: string, section: string, step = 1, min?: number, max?: number): CatalogField =>
  ({ key, label, section, type: 'number', step, ...(min !== undefined && { min }), ...(max !== undefined && { max }) });
const date = (key: string, label: string, section: string, type: 'date' | 'datetime' = 'date'): CatalogField =>
  ({ key, label, section, type });
const flag = (key: string, label: string, section: string): CatalogField => ({ key, label, section, type: 'boolean' });
const choice = (key: string, label: string, section: string, labels: string[]): CatalogField =>
  ({ key, label, section, type: 'choice', options: labels.map((label, value) => ({ value, label })) });
const readOnly = (field: CatalogField): CatalogField => ({ ...field, readOnly: true });

export const parameterModules = ['Ventas y compras', 'Ventas', 'Compras', 'Contabilidad', 'Sucursales (clis)', 'POS'];
const measurements = 'Unidad de medida';
const parameter = 'Identificación';
const address = 'Datos de contacto';
const balances = 'Comisiones y saldos';
const payroll = 'Nómina';
const family = 'Familia';
const warehouse = 'Almacén';
const distribution = 'Distribución';
const pointOfSale = 'Punto de venta';
const digit = (index: number) => index + 11;
const description = text('CATDESCR', 'Descripción', 'Identificación', 120);

export const catalogFields: Record<CatalogKind, CatalogField[]> = {
  units: [
    text('UDESCR', 'Descripción', measurements, 15),
    text('UDESCRAMECE', 'Descr. AMECE', measurements, 25),
    text('UABREGEN', 'Abreviación genérica', measurements, 6),
    number('UEQUIV', 'Equivale a', measurements, 0.000001, 0),
    choice('UTIPO', 'Tipo', measurements, ['Unidad (PZ)', 'Volumen (L)', 'Peso (K)', 'Longitud (M)', 'Tiempo (MN)', 'Caja genérica', 'Caja genérica proveedor']),
    ...Array.from({ length: 20 }, (_, index) => text(`UTALLA${digit(index)}`, String(index + 1), 'Tallas', 4)),
    ...Array.from({ length: 20 }, (_, index) => number(`UCORR${digit(index)}`, String(index + 1), 'Corrida', 0.1, 0)),
  ],
  parameters: [
    text('AGDESCR', 'Nombre', parameter, 45),
    text('AGCIANAME', 'Razón social', parameter, 45),
    text('AGDIR', 'Dirección', address, 45),
    text('AGCOLONIA', 'Colonia', address, 40),
    text('AGCD', 'Cd. y Edo.', address, 45),
    text('AGTEL', 'Teléfonos', address, 15),
    text('AGRFC', 'R.F.C.', address, 15),
    text('AGMAIL', 'e-Mail', address, 45),
    text('AGOBS', 'Observaciones', address, 200, 'textarea'),
    number('AGPORC1', 'ComiVenta', balances, 0.01),
    number('AGPORC2', 'Pago', balances, 0.01),
    number('AGCIA', 'Cia.', balances, 1, 0, 2147483647),
    number('AGSALDOANT', 'Saldo anterior', balances, 0.01),
    text('AGPAPA', 'Padre', balances, 4),
    number('AGCOLUMNA', 'Columna', balances, 1, 0, 255),
    number('AGSALDO', 'Saldo', balances, 0.01),
    number('AGIVA', '% IVA', balances, 0.01),
    number('AGRETENER', 'Retención', balances, 0.01),
    number('AGCREDITO', 'Crédito', balances, 0.01),
    readOnly(number('AVAILABLE', 'Disponible', balances, 0.01)),
    number('AGHORAS', 'Horas', balances, 1, 0, 255),
    readOnly(choice('AGTIPO', 'Tipo', balances, ['Ambos', ...parameterModules.slice(1)])),
    ...Array.from({ length: 6 }, (_, index) => number(`AGT${index + 1}`, `Días ${index + 1}`, 'Pago de comisión por retraso', 1, 0, 2147483647)),
    ...Array.from({ length: 7 }, (_, index) => number(`AGCAST${index}`, `Porcentaje ${index + 1}`, 'Pago de comisión por retraso', 0.01, 0, 100)),
    ...['Rojo', 'Negro', 'Estrella', 'S. Estrella'].flatMap((label, index) => [
      number(`AGPORCFR${index + 1}`, `${label} %`, 'Friedman', 0.0001),
      number(`AGFIJOFR${index + 1}`, `${label} fijo`, 'Friedman', 1, 0, 2147483647),
    ]),
    date('AGALTA', 'Alta', payroll),
    date('AGENTRADA', 'Entrada', payroll, 'datetime'),
    date('AGSALIDA', 'Salida', payroll, 'datetime'),
    number('AGDIASTRAB', 'Días laborados', payroll, 1, 0, 255),
    number('AGSUELDO', 'Sueldo diario', payroll, 0.01),
    number('AGDEDUCCIONES', 'Deducciones', payroll, 0.01),
    text('AGPUESTO', 'Puesto', payroll, 30),
    text('AGCURP', 'CURP', payroll, 20),
    text('AGIMSS', 'IMSS', payroll, 20),
  ],
  families: [
    text('FAMDESCR', 'Nombre', family, 30),
    number('FAMPROCMIN', 'Porcentaje mínimo', family, 0.01),
    number('FAMPORCMIN2', 'Segundo porcentaje mínimo', family, 0.01),
    number('FAMPRECIO', 'Precio', family, 0.01),
    number('FAMCONSEC', 'Consecutivo', family, 1, 0, 2147483647),
    number('FAMCOLUMNA', 'Columna', family, 1, 0, 2147483647),
    text('FAMPADRE', 'Padre', family, 4),
    text('FAMPRV', 'Proveedor', family, 6),
    text('FAMOBS', 'Observaciones', family, 200, 'textarea'),
    number('FAMTIEMPO', 'Días stk', family, 1, 0, 2147483647),
    number('FAMTIEMPOENTREGA', 'Tiempo embarque', family, 1, 0),
    number('FAMMESESANALISIS', 'Días de análisis', family, 1, 0, 255),
    number('FAMMINIMOTDA', 'Mínimo en tda.', family, 1, 0, 2147483647),
    number('FAMMAXIMOTIENDA', 'Máximo en tda.', family, 1, 0, 2147483647),
    number('FAMFACTOR', 'Factor mínimo en POS', family, 0.01, 0),
    number('FAMCANTCAJA', 'Cant. x caja', family, 1, 0, 2147483647),
  ],
  warehouses: [
    text('CATDESCR', 'Nombre', warehouse, 120),
    number('CATCIA', 'Cia.', warehouse, 1, 0, 2147483647),
    readOnly(number('CATMULTICIA', 'Multi Cia.', warehouse)),
    text('CATDIR', 'Dirección', address, 45),
    text('CATNUMEXT', 'No. Ext.', address, 31),
    text('CATNUMINT', 'No. Int.', address, 31),
    text('CATCOLONIA', 'Colonia', address, 60),
    text('CATCD', 'Ciudad', address, 45),
    text('CATDELEGACION', 'Municipio', address, 50),
    text('CATEDO', 'Estado', address, 36),
    text('CATCP', 'C.P.', address, 5),
    text('CATPAIS', 'País', address, 3),
    number('CATUSOHORARIO', 'Huso horario', address, 1, -24, 24),
    text('CATCONTACTO', 'Encargado', address, 45),
    text('CATGLN', 'GLN', address, 16),
    number('CATCDNUM', 'Centro de Distr.', distribution, 1, 0, 255),
    flag('CATESCD', 'Es C.D.', distribution),
    text('CATZONA', 'Zona de reparto', distribution, 2),
    number('CATPRIORIDAD', 'Prioridad', distribution, 1, 0, 255),
    text('CATGRUPO', 'Grupo', distribution, 4),
    number('CATFACTOR', 'Factor sems. stk', distribution, 0.01, 0),
    number('CATCAPACIDAD', 'Capacidad', distribution, 1, 0, 2147483647),
    number('CATFACTORMAX', 'Factor recoger', distribution, 0.01, 0),
    number('CATLISTA', 'Lista default', distribution, 1, 0, 255),
    text('CATUSUARIOS', 'Usuarios', warehouse, 1000, 'textarea'),
    ...['Lun.', 'Mar.', 'Mié.', 'Jue.', 'Vie.', 'Sáb.', 'Dom.'].map((label, index) =>
      number(`CATD${index + 1}`, label, 'Friedman', 0.1, 0, 100)),
    ...Array.from({ length: 6 }, (_, index) => text(`CATPAR${index + 4}`, `Parámetro ${index + 4}`, 'Clasificadores', 3)),
    readOnly(date('CATALTA', 'Alta', pointOfSale)),
    date('CATPOSCORTE', 'Último corte', pointOfSale),
    date('CATPOSTRABAJO', 'Fecha de trabajo', pointOfSale),
    text('CATCAJERO', 'Cajero principal', pointOfSale, 6),
    flag('CATCAJA', 'Caja independiente', pointOfSale),
    number('CATVALORCORTE', 'Máximo efectivo', pointOfSale, 1, 0),
    number('CATCUOTA', 'Cuota', pointOfSale, 0.01, 0),
    choice('CATFORMATO2', 'Formato', pointOfSale, ['Normal', 'Alterno A', 'Alterno B']),
    text('CATENTRASEM', 'Entrada semana', pointOfSale, 5),
    text('CATENTRASAB', 'Entrada sábado', pointOfSale, 5),
    text('CATENTRADOM', 'Entrada domingo', pointOfSale, 5),
    text('CATSALESEM', 'Salida semana', pointOfSale, 5),
    text('CATSALESAB', 'Salida sábado', pointOfSale, 5),
    text('CATSALEDOM', 'Salida domingo', pointOfSale, 5),
    number('CATVALORVTA', 'Stk. a $ vta.', pointOfSale, 0.01),
    number('CATVALORCOSTO', 'Stk. a $ costo', pointOfSale, 0.01),
    number('CATPOSSTK', 'Stk. piezas', pointOfSale, 1),
    text('CATCOMENTARIO', 'Comentario', pointOfSale, 60),
    choice('CATSYNC', 'Sincronizar', pointOfSale, ['No', 'TOL', 'SPOS']),
    text('CATCONVENIO', 'Convenio', 'Depósitos', 10),
    text('CATREFER', 'Referencia', 'Depósitos', 6),
    number('CATNUMSURT', 'Consecutivo de surtido', pointOfSale, 1, 0, 2147483647),
    date('CATVENCEAPART', 'Vencimiento apartados', pointOfSale),
  ],
  'price-lists': [description],
  tariffs: [description],
  policies: [description],
  'cost-centers': [
    description,
    number('CATPRORRA1', 'Venta', 'Prorrateo', 0.01),
    number('CATPRORRA2', 'Inventario', 'Prorrateo', 0.01),
    number('CATPRORRA3', 'Distancia', 'Prorrateo', 0.01),
    number('CATPRORRA4', 'Antigüedad', 'Prorrateo', 0.01),
  ],
  locations: [description],
  tailoring: [description],
  titles: [description],
};

const typedCatalog = { table: 'FALMCAT', id: 'CATSEQ', code: 'CATCOD', description: 'CATDESCR', maxLength: 6 } as const;

export const catalogIdentity = {
  units: { table: 'FUNIDAD', id: 'USEQ', code: 'UCOD', description: 'UDESCR', maxLength: 3 },
  parameters: { table: 'FAG', id: 'AGSEQ', code: 'AGNUM', description: 'AGDESCR', maxLength: 4 },
  families: { table: 'FFAM', id: 'FAMSEQ', code: 'FAMNUM', description: 'FAMDESCR', maxLength: 4 },
  warehouses: { table: 'FALMCAT', id: 'CATSEQ', code: 'CATALM', description: 'CATDESCR', maxLength: 6 },
  'price-lists': { ...typedCatalog, maxLength: 2 },
  tariffs: typedCatalog,
  policies: typedCatalog,
  'cost-centers': typedCatalog,
  locations: typedCatalog,
  tailoring: { ...typedCatalog, maxLength: 2 },
  titles: typedCatalog,
} as const;

