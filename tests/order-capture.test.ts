import express from 'express';
import request from 'supertest';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CaptureOrder } from '../src/modules/sales/orders/application/use-cases/capture-order.js';
import { amountInWords, captureMinimumPrice, captureTotals, convertCaptureAmount } from '../src/modules/sales/orders/domain/entities/order-capture-totals.js';
import type { CaptureInput, CaptureProduct, OrderCaptureRepository } from '../src/modules/sales/orders/domain/repositories/order-capture-repository.js';
import { createOrderCaptureRouter, captureInputSchema } from '../src/modules/sales/orders/presentation/http/order-capture-router.js';
import { errorHandler } from '../src/shared/infrastructure/http/error-handler.js';

const pool = vi.hoisted(() => ({ getConnection: vi.fn(), execute: vi.fn() }));
vi.mock('../src/shared/infrastructure/database/legacy-mysql-pool.js', () => ({ legacyMysqlPool: pool }));
import { LegacyMysqlOrderCaptureDataSource } from '../src/modules/sales/orders/infrastructure/datasources/legacy-mysql-order-capture-data-source.js';
import { LegacyMysqlOrderReferenceDataSource } from '../src/modules/sales/orders/infrastructure/datasources/legacy-mysql-order-reference-data-source.js';
import { LegacyMysqlOrdersDataSource } from '../src/modules/sales/orders/infrastructure/datasources/legacy-mysql-orders-data-source.js';
import { Order } from '../src/modules/sales/orders/domain/entities/order.js';

const input: CaptureInput = {
  warehouse: '01', typeCode: 'P', customerCode: '000001', customerOrderNumber: 'TEST',
  orderedAt: '2026-09-14', from: '2026-09-14', dueAt: '2026-09-14', department: '', initial: false,
  agentCode: '1202', termsDays: 30, store: '302', observations: '', documentKind: 'quote',
  exchangeRate: 1, boxes: 0, branch: 0, collectionCurrency: 'PESOS', commission: 0,
  orderDiscounts: [0, 0, 0, 0],
  noPartialDeliveries: false, transportation: '', deliveryAddress: ['', '', ''], contact: '', additionalComments: '',
  lines: [{ productCode: '01300958', quantity: 1, price: 59.05, discount: 0 }],
};
const product: CaptureProduct = {
  id: 13288, code: '01300958', description: 'TEST', unit: 'M', price: 59.05, cost: 40, costCurrencyId: 1, taxPercentage: 16,
  excisePercentage: 0, currencyId: 1, stock: 5, assigned: 1, available: 4, weight: 16.08, volume: 0,
};
const repository = (): OrderCaptureRepository => ({
  options: vi.fn().mockResolvedValue({ warehouses: [], types: [] }),
  customer: vi.fn(), searchCustomers: vi.fn(), searchProducts: vi.fn(), product: vi.fn(), create: vi.fn(), convertQuote: vi.fn(),
  productFamilies: vi.fn(),
  setAuthorization: vi.fn(), setAssignment: vi.fn(),
});
const app = (repo: OrderCaptureRepository, company?: number) => express().use(express.json())
  .use((_req, res, next) => { res.locals.userAccess = { company }; next(); })
  .use(createOrderCaptureRouter(new CaptureOrder(repo, { verify: async () => 21 }))).use(errorHandler);
afterEach(() => { pool.execute.mockReset(); vi.clearAllMocks(); vi.restoreAllMocks(); });

describe('Alta de pedidos capturada', () => {
  it('excluye las versiones locales con parámetros en la búsqueda y el conteo de MySQL legado', async () => {
    pool.execute.mockResolvedValueOnce([[]]).mockResolvedValueOnce([[{ total: 0 }]]);
    await expect(new LegacyMysqlOrdersDataSource().search({
      orderNumber: 'P01', excludeIds: [72391, 72392], limit: 25, offset: 50,
    })).resolves.toEqual({ items: [], total: 0 });
    const filter = 'FPENC.PESEQ NOT IN (?, ?) AND PENUM LIKE ?';
    expect(pool.execute).toHaveBeenNthCalledWith(1, expect.stringContaining(filter), [72391, 72392, 'P01%', 25, 50]);
    expect(pool.execute).toHaveBeenNthCalledWith(2, expect.stringContaining(filter), [72391, 72392, 'P01%']);
  });

  it('consulta familias y aplica una máscara de trece posiciones al almacén activo', async () => {
    const repo = repository();
    const families = [{ position: 1, label: 'PROVEEDOR', start: 0, width: 2, options: [{ code: 'VT', description: 'Prueba' }] }];
    vi.mocked(repo.productFamilies).mockResolvedValue(families);
    vi.mocked(repo.searchProducts).mockResolvedValue([]);
    const http = request(app(repo));
    await http.get('/capture/product-families').expect(200, { data: families });
    await http.get('/capture/products').query({ warehouse: '01', familyPattern: 'VT' }).expect(400);
    const familyPattern = 'VT' + '*'.repeat(11);
    await http.get('/capture/products').query({ warehouse: '01', familyPattern }).expect(200, { data: [] });
    expect(repo.searchProducts).toHaveBeenCalledWith({ familyPattern }, '01', 50);
    await http.get('/capture/products').query({ warehouse: '12', familyPattern, exactCode: '01201603' }).expect(200, { data: [] });
    expect(repo.searchProducts).toHaveBeenLastCalledWith({ familyPattern, exactCode: '01201603' }, '12', 50);
    await http.get('/capture/products').query({ warehouse: '01', familyPattern, exactCode: '01201603000000' }).expect(400);

    pool.execute.mockResolvedValueOnce([[]]);
    await new LegacyMysqlOrderCaptureDataSource().searchProducts({ familyPattern, exactCode: '01201603' }, '12', 25);
    const [sql, parameters] = pool.execute.mock.calls[0]!;
    expect(sql).toContain('AND FINV.ICOD=?');
    expect(parameters).toEqual(['12', '', '', '', '', '', '', '', 'VT' + '_'.repeat(11), '01201603', 25]);
  });

  it('limita el prefijo de Familias al código del producto, la máscara y el almacén activo', async () => {
    const repo = repository();
    vi.mocked(repo.searchProducts).mockResolvedValue([]);
    const http = request(app(repo));
    const familyPattern = 'VT' + '*'.repeat(11);
    const codePrefix = '01%_';
    await http.get('/capture/products').query({ warehouse: '12', familyPattern, codePrefix }).expect(200, { data: [] });
    expect(repo.searchProducts).toHaveBeenCalledWith({ familyPattern, codePrefix }, '12', 50);
    await http.get('/capture/products').query({ warehouse: '12', codePrefix: '  ' }).expect(400);
    await http.get('/capture/products').query({ warehouse: '12', codePrefix: '01201603000000' }).expect(400);
    pool.execute.mockResolvedValueOnce([[]]);
    await new LegacyMysqlOrderCaptureDataSource().searchProducts({ familyPattern, codePrefix }, '12', 25);
    const [sql, parameters] = pool.execute.mock.calls[0]!;
    expect(sql).toContain('FALM.ALMNUM=?');
    expect(sql).toContain("RPAD(COALESCE(FINV.IFAM,''),13,' ') LIKE ?");
    expect(sql).toContain('AND LEFT(FINV.ICOD,CHAR_LENGTH(?))=?');
    expect(parameters).toEqual(['12', '', '', '', '', '', '', '', 'VT' + '_'.repeat(11), codePrefix, codePrefix, 25]);
  });

  it('consulta sólo los almacenes configurados del catálogo de México', async () => {
    pool.execute
      .mockResolvedValueOnce([[{ code: '01', description: 'SUC. MEXICO' }, { code: '12', description: 'RESGUARDO MTY' }]])
      .mockResolvedValueOnce([[]])
      .mockResolvedValueOnce([[{ warehouse: '12', captureFrom: '2025-01-01', captureUntil: '2025-10-31' }]]);

    const source = new LegacyMysqlOrderReferenceDataSource(['1', '12', '01', '02', '99']);
    await expect(source.options()).resolves.toMatchObject({
      warehouses: [{ code: '01', description: 'SUC. MEXICO' }, { code: '12', description: 'RESGUARDO MTY' }],
      defaultWarehouse: '12',
      capturePeriod: { start: '2025-01-01', end: '2025-10-31' },
    });
    const [sql, params] = pool.execute.mock.calls[0]!;
    expect(sql).toContain("WHERE CATTIPO='' AND CATMULTICIA=? AND CATCIA IN (0,?)");
    expect(sql).toContain('AND CATALM IN (?,?,?,?)');
    expect(sql).toContain('ORDER BY CATALM,CATSEQ');
    expect(params).toEqual([1, 1, '01', '12', '02', '99']);
    expect(pool.getConnection).not.toHaveBeenCalled();
  });

  it('resuelve el tipo de México y usa un folio histórico superior al contador', async () => {
    pool.execute
      .mockResolvedValueOnce([[{ id: 1, warehouse: '01', orderType: 'P' }]])
      .mockResolvedValueOnce([[{ code: 'P', counter: 19405, width: 7, taxPercentage: 16, description: 'PEDIDO MEX' }]])
      .mockResolvedValueOnce([[{ number: 'P019410' }]]);
    const source = new LegacyMysqlOrderReferenceDataSource();
    await expect(source.orderNumberSeries(1)).resolves.toMatchObject({ code: 'P', digits: 6, lastNumber: 19410 });
    expect(pool.execute).toHaveBeenNthCalledWith(2, expect.stringContaining("TIMULTICIA IN (0,?) AND TIMODULO=3 AND TICLA=?"), [1, 'P']);
    expect(pool.execute).toHaveBeenNthCalledWith(3, expect.stringContaining('FROM FPENC'), ['P%', '^P[0-9]{6}$']);
    pool.execute.mockResolvedValueOnce([[{ id: 3, warehouse: '03', orderType: 'PV' }]]).mockResolvedValueOnce([[]]);
    await expect(source.orderNumberSeries(3)).rejects.toMatchObject({ code: 'ORDER_MOVEMENT_MISSING' });
  });

  it('continúa el tipo de OMNIS con el mayor consecutivo confirmado y los valores efectivos del catálogo', async () => {
    pool.execute
      .mockResolvedValueOnce([[{ id: 1, warehouse: '01', orderType: 'P' }]])
      .mockResolvedValueOnce([[{ code: 'P', counter: 20000, width: 8, taxPercentage: 19, description: 'PEDIDO MEX' }]])
      .mockResolvedValueOnce([[{ code: 'P', width: 7, counter: 19405, historicalFolio: 'P0019410', shared: 0 }]]);
    const source = new LegacyMysqlOrderReferenceDataSource(['01'], '', { code: 'P', lastNumber: 19410 });
    await expect(source.orderNumberSeries(1)).resolves.toEqual({
      code: 'P', description: 'PEDIDO MEX', taxPercentage: 19, digits: 7, lastNumber: 20000, webOnly: true,
    });
    expect(pool.execute).toHaveBeenNthCalledWith(3, expect.stringContaining('ORDER BY CAST(SUBSTRING(PENUM,?) AS UNSIGNED) DESC'),
      ['P%', '^P[0-9]+$', 2, '^P[0-9]*$', 'P', 3, 'P']);
  });

  it.each([false, true])('valida un prefijo web sin consultar el contador del tipo de pedido (ocupado: %s)', async occupied => {
    pool.execute
      .mockResolvedValueOnce([[{ id: 1, warehouse: '01', orderType: 'P' }]])
      .mockResolvedValueOnce([[{ code: 'P', taxPercentage: 16, description: 'PEDIDO MEX' }]])
      .mockResolvedValueOnce([occupied ? [{ collision: 1 }] : []]);
    const source = new LegacyMysqlOrderReferenceDataSource(['01'], '', { code: '', lastNumber: undefined }, 'PW');
    if (occupied) {
      await expect(source.orderNumberSeries(1)).rejects.toMatchObject({ code: 'ORDER_WEB_SERIES_IN_USE' });
    } else {
      await expect(source.orderNumberSeries(1)).resolves.toEqual({
        code: 'P', description: 'PEDIDO MEX', taxPercentage: 16, folioPrefix: 'PW', digits: 6, lastNumber: 0, webOnly: true,
      });
    }
    expect(pool.execute.mock.calls[1]?.[0]).not.toMatch(/TINUM|TICEROS/);
    expect(pool.execute.mock.calls[2]?.[1]).toEqual(['PW', 'PW', 'PW%', '^PW[0-9]+$']);
  });

  it.each([
    [{ counter: 19408, historicalFolio: 'P019411', shared: 0 }, 'ORDER_OMNIS_SERIES_MOVED'],
    [{ counter: 19411, historicalFolio: 'P019410', shared: 0 }, 'ORDER_OMNIS_SERIES_MOVED'],
    [{ counter: 19408, historicalFolio: 'P019410', shared: 1 }, 'ORDER_OMNIS_SERIES_SHARED'],
    [undefined, 'ORDER_OMNIS_SERIES_MOVED'],
  ])('bloquea la serie de OMNIS ante una lectura incompatible (%j)', async (native, code) => {
    pool.execute
      .mockResolvedValueOnce([[{ id: 1, warehouse: '01', orderType: 'P' }]])
      .mockResolvedValueOnce([[{ code: 'P', counter: 19408, width: 7, taxPercentage: 16, description: 'PEDIDO MEX' }]])
      .mockResolvedValueOnce([native ? [{ code: 'P', width: 7, ...native }] : []]);
    const source = new LegacyMysqlOrderReferenceDataSource(['01'], '', { code: 'P', lastNumber: 19410 });
    await expect(source.orderNumberSeries(1)).rejects.toMatchObject({ code });
  });

  it('bloquea el piloto si cambia el tipo asignado en la multicía México', async () => {
    pool.execute.mockResolvedValueOnce([[{ id: 1, warehouse: '01', orderType: 'XA' }]]);
    const source = new LegacyMysqlOrderReferenceDataSource(['01'], '', { code: 'P', lastNumber: 19410 });
    await expect(source.orderNumberSeries(1)).rejects.toMatchObject({ code: 'ORDER_OMNIS_SERIES_CHANGED' });
    expect(pool.execute).toHaveBeenCalledTimes(1);
  });

  it('validates the company for options and order creation', async () => {
    const repo = repository();
    const http = request(app(repo, 1));
    await http.get('/capture/options').expect(200);
    expect(repo.options).toHaveBeenLastCalledWith(1);
    await http.get('/capture/options?companyId=2').expect(403);
    await http.post('/capture?companyId=2').send(input).expect(403);
    await http.get('/capture/options?companyId=invalid').expect(400);
    expect(repo.create).not.toHaveBeenCalled();
    await request(app(repo, 2)).get('/capture/options?companyId=2').expect(200);
    expect(repo.options).toHaveBeenLastCalledWith(2);
  });

  it('reproduce los importes de 01300958 y admite múltiples partidas con descuento', () => {
    expect(captureTotals([{ input: input.lines[0]!, product }])).toMatchObject({ subtotal: 59.05, tax: 9.45, total: 68.5, quantity: 1 });
    const totals = captureTotals([
      { input: { ...input.lines[0]!, quantity: 2, discount: 10 }, product },
      { input: input.lines[0]!, product },
    ]);
    expect(totals).toMatchObject({ quantity: 3, subtotal: 177.15, discount: 11.81, tax: 26.45, total: 191.79 });
    expect(amountInWords(68.5)).toBe('SESENTA Y OCHO 50/100');
    expect(amountInWords(999.999)).toBe('MIL 00/100');
  });
  it('convierte precios y costos entre pesos y dólares con el T.C. capturado', () => {
    const usdProduct = {...product,price:10,cost:8,currencyId:2 as const,costCurrencyId:2 as const};
    expect(convertCaptureAmount(10,2,1,20)).toBe(200);
    expect(convertCaptureAmount(200,1,2,20)).toBe(10);
    expect(captureMinimumPrice({...usdProduct,cost:160,costCurrencyId:1},2,20)).toBe(8);
    expect(captureTotals([{input:{productCode:'USD',quantity:2,price:10,discount:0,currencyId:2},product:usdProduct}],1,20))
      .toMatchObject({subtotal:400,tax:64,total:464});
  });
  it('aplica cuatro descuentos de pedido en cascada después del descuento de partida', () => {
    const totals = captureTotals(
      [{input:{...input.lines[0]!,price:100,discount:10},product}],
      1, 1, [10,20,0,0],
    );
    expect(totals).toMatchObject({subtotal:100,discount:35.2,tax:10.37,total:75.17});
  });
  it('valida fechas reales, cantidades, campos desconocidos y evita folios del cliente HTTP', () => {
    expect(captureInputSchema.safeParse(input).success).toBe(true);
    for (const invalid of [ { ...input, orderedAt: '2026-02-30' }, { ...input, number: 'P999999' },
      { ...input, from: '2026-09-15' }, { ...input, lines: [] },
      { ...input, lines: [{ ...input.lines[0], quantity: 0 }] },
      { ...input, lines: [{ ...input.lines[0], price: Number.NaN }] } ]) {
      expect(captureInputSchema.safeParse(invalid).success).toBe(false);
    }
  });
  it('responde 400 antes de acceder al origen y expone opciones estáticas', async () => {
    const repo = repository();
    await request(app(repo)).post('/capture').send({ ...input, warehouse: '' }).expect(400);
    expect(repo.create).not.toHaveBeenCalled();
    await request(app(repo)).get('/capture/options').expect(200, { data: { warehouses: [], types: [] } });
    await request(app(repo)).get('/capture/products/01300958?warehouse=01&typeCode=INVALID').expect(400);
    expect(repo.product).not.toHaveBeenCalled();
  });
  it('busca coincidencias por código, nombre y RFC con filtros parametrizados', async () => {
    const repo = repository();
    vi.mocked(repo.searchCustomers).mockResolvedValue([]);
    await request(app(repo)).get('/capture/customers?code=000&name=ACERO&taxId=TUV&limit=25').expect(200, { data: [] });
    expect(repo.searchCustomers).toHaveBeenCalledWith({ code: '000', name: 'ACERO', taxId: 'TUV' }, 25);
    await request(app(repo)).get('/capture/customers').expect(400);

    pool.execute.mockResolvedValueOnce([[]]);
    await new LegacyMysqlOrderCaptureDataSource().searchCustomers({ code: '000', name: 'ACERO', taxId: 'TUV' }, 25);
    expect(pool.execute.mock.calls[0]?.[1]).toEqual(['000', '000', '000', 'ACERO', 'ACERO', 'TUV', 'TUV', 25]);
  });
  it('busca productos por código o IEAN, descripción y proveedor en el almacén 01', async () => {
    const repo = repository();
    vi.mocked(repo.searchProducts).mockResolvedValue([]);
    await request(app(repo)).get('/capture/products?warehouse=01&code=TSC480&description=TUBO&supplierCode=PRV&limit=25').expect(200, { data: [] });
    expect(repo.searchProducts).toHaveBeenCalledWith({ code:'TSC480', description:'TUBO', supplierCode:'PRV' }, '01', 25);
    await request(app(repo)).get('/capture/products?warehouse=01').expect(400);

    pool.execute.mockResolvedValueOnce([[{
      id:13268,code:'01300938',description:'TUBO',available:'4',price:'77.80',warehouse:'01',
      currencyId:1,family:'A',secondaryFamily:'B',nextReceipt:null,supplierCode:'PRV',
    }]]);
    await expect(new LegacyMysqlOrderCaptureDataSource().searchProducts({code:'TSC480',description:'TUBO',supplierCode:'PRV'},'01',25))
      .resolves.toEqual([expect.objectContaining({code:'01300938',available:4,price:77.8})]);
    expect(pool.execute.mock.calls[0]?.[1]).toEqual(['01','TSC480','TSC480','TSC480','TUBO','TUBO','PRV','PRV',25]);
  });
  it('rechaza tablas no transaccionales sin iniciar escrituras', async () => {
    const c = { execute: vi.fn().mockResolvedValue([[{engine:'MyISAM'}]]), beginTransaction: vi.fn(), rollback: vi.fn(), release: vi.fn(), commit: vi.fn() };
    pool.getConnection.mockResolvedValue(c);
    await expect(new LegacyMysqlOrderCaptureDataSource().create(input)).rejects.toMatchObject({ code: 'ORDER_CAPTURE_CONFLICT' });
    expect(c.beginTransaction).not.toHaveBeenCalled(); expect(c.commit).not.toHaveBeenCalled(); expect(c.release).toHaveBeenCalled();
  });
  it('bloquea folio y revierte la transacción ante una colisión, sin insertar encabezado', async () => {
    const c = { execute: vi.fn().mockResolvedValueOnce([Array.from({length:7},()=>({engine:'InnoDB'}))])
      .mockResolvedValueOnce([[{id:2,code:'P',counter:21063,width:7}]])
      .mockResolvedValueOnce([[{id:123}]]), beginTransaction: vi.fn(), rollback: vi.fn(), release: vi.fn(), commit: vi.fn() };
    pool.getConnection.mockResolvedValue(c);
    await expect(new LegacyMysqlOrderCaptureDataSource().create(input)).rejects.toMatchObject({ code: 'ORDER_CAPTURE_CONFLICT' });
    expect(c.execute.mock.calls[1]?.[0]).toContain('FOR UPDATE');
    expect(c.execute.mock.calls.every(([sql]) => !String(sql).startsWith('INSERT'))).toBe(true);
    expect(c.rollback).toHaveBeenCalledOnce(); expect(c.commit).not.toHaveBeenCalled(); expect(c.release).toHaveBeenCalledOnce();
  });
  it('resuelve el código de IVA 0 usando TIIVA0=16, no como exención', async () => {
    pool.execute.mockResolvedValueOnce([[{id:2,code:'P',tax0:16,tax1:0,tax2:0}]])
      .mockResolvedValueOnce([[]])
      .mockResolvedValueOnce([[{...product,taxCode:0,pesoCost:40,dollarCost:2}]])
      .mockResolvedValueOnce([[]])
      .mockResolvedValueOnce([[{stock:5,assigned:1}]]);
    await expect(new LegacyMysqlOrderCaptureDataSource().product('01300958','01','P','000001'))
      .resolves.toMatchObject({ taxPercentage:16,available:4,cost:40,costCurrencyId:1 });
    expect(pool.execute.mock.calls[4]?.[1]).toEqual(['01300958     01']);
  });
  it('usa lista 5 para pesos y lista 6 para dólares al validar el costo', async () => {
    pool.execute.mockResolvedValueOnce([[{id:2,code:'P',tax0:16,tax1:0,tax2:0}]])
      .mockResolvedValueOnce([[]])
      .mockResolvedValueOnce([[{...product,currencyId:2,taxCode:0,pesoCost:800,dollarCost:40}]])
      .mockResolvedValueOnce([[]])
      .mockResolvedValueOnce([[{stock:5,assigned:1}]]);
    await expect(new LegacyMysqlOrderCaptureDataSource().product('01300958','01','P','000001'))
      .resolves.toMatchObject({currencyId:2,cost:40,costCurrencyId:2});
    expect(pool.execute.mock.calls[2]?.[0]).toContain('ILISTA5 AS "pesoCost"');
    expect(pool.execute.mock.calls[2]?.[0]).toContain('ILISTA6 AS "dollarCost"');
  });
  it('resuelve IEAN sin distinguir mayúsculas y continúa con el ICOD canónico', async () => {
    const eanProduct = { ...product, id:13268, code:'01300938' };
    pool.execute.mockResolvedValueOnce([[{id:2,code:'P',tax0:16,tax1:0,tax2:0}]])
      .mockResolvedValueOnce([[{code:'01300938'}]])
      .mockResolvedValueOnce([[{...eanProduct,taxCode:0,pesoCost:40,dollarCost:2}]])
      .mockResolvedValueOnce([[]])
      .mockResolvedValueOnce([[{stock:5,assigned:1}]]);
    await expect(new LegacyMysqlOrderCaptureDataSource().product('tsc480','01','P','000001')).resolves.toMatchObject({ id:13268,code:'01300938' });
    expect(pool.execute.mock.calls[1]?.[0]).toContain('FALM.ALMNUM=?');
    expect(pool.execute.mock.calls[1]?.[1]).toEqual(['tsc480','01']);
    expect(pool.execute.mock.calls[2]?.[1]).toEqual(['01300938']);
  });
  it.each(['1','01',' 1 ','01 '])('usa México canónico al cargar un código o IEAN con almacén %s', async warehouse => {
    pool.execute.mockResolvedValueOnce([[{id:2,code:'P',tax0:16,tax1:0,tax2:0}]])
      .mockResolvedValueOnce([[{code:'01300958'}]])
      .mockResolvedValueOnce([[{...product,taxCode:0,pesoCost:40,dollarCost:2}]])
      .mockResolvedValueOnce([[]])
      .mockResolvedValueOnce([[{stock:5,assigned:1}]]);
    await expect(new LegacyMysqlOrderCaptureDataSource().product('tsc480',warehouse,'P','000001'))
      .resolves.toMatchObject({code:'01300958',available:4});
    expect(pool.execute.mock.calls[1]?.[1]).toEqual(['tsc480','01']);
    expect(pool.execute.mock.calls[4]?.[1]).toEqual(['01300958     01']);
  });
  it('busca coincidencias con ALMNUM=01 cuando el pedido heredado tiene almacén 1', async () => {
    pool.execute.mockResolvedValueOnce([[]]);
    await new LegacyMysqlOrderCaptureDataSource().searchProducts({code:'TSC480'},'1',25);
    expect(pool.execute.mock.calls[0]?.[1]).toEqual(['01','TSC480','TSC480','TSC480','','','','',25]);
  });
  it('consulta productos usando el almacén real del pedido, sin aplicar el permiso de alta de México', async () => {
    pool.execute.mockResolvedValueOnce([[{id:2,code:'P',tax0:16,tax1:0,tax2:0}]])
      .mockResolvedValueOnce([[{code:'01300958'}]])
      .mockResolvedValueOnce([[{...product,taxCode:0,pesoCost:40,dollarCost:2}]])
      .mockResolvedValueOnce([[]])
      .mockResolvedValueOnce([[{stock:5,assigned:1}]]);
    await expect(new LegacyMysqlOrderCaptureDataSource().product('tsc480','03','P','000001')).resolves.toMatchObject({code:'01300958'});
    expect(pool.execute.mock.calls[1]?.[1]).toEqual(['tsc480','03']);
    expect(pool.execute.mock.calls[4]?.[1]).toEqual(['01300958     03']);
    expect(pool.execute.mock.calls.every(([sql]) => String(sql).startsWith('SELECT'))).toBe(true);
  });
  it('responde 404 si el producto existe pero no en el almacén activo, para abrir la búsqueda', async () => {
    pool.execute.mockResolvedValueOnce([[{id:2,code:'P',tax0:16,tax1:0,tax2:0}]])
      .mockResolvedValueOnce([[]])
      .mockResolvedValueOnce([[{...product,taxCode:0,pesoCost:40,dollarCost:2}]])
      .mockResolvedValueOnce([[]]).mockResolvedValueOnce([[]]);
    await expect(new LegacyMysqlOrderCaptureDataSource().product('01300958','01','P','000001')).rejects.toMatchObject({statusCode:404});
  });
  it('mantiene las búsquedas parametrizadas y sin distinguir mayúsculas, sin sustituir el almacén', async () => {
    pool.execute.mockResolvedValueOnce([[]]);
    const source=new LegacyMysqlOrderCaptureDataSource();
    await source.searchProducts({code:'tsc480',description:'tubo'},'03',25);
    expect(pool.execute.mock.calls[0]?.[0]).toContain("UPPER(FINV.IEAN) LIKE CONCAT(UPPER(?),'%')");
    expect(pool.execute.mock.calls[0]?.[0]).toContain("UPPER(FINV.IDESCR) LIKE CONCAT('%',UPPER(?),'%')");
    expect(pool.execute.mock.calls[0]?.[1]).toEqual(['03','tsc480','tsc480','tsc480','tubo','tubo','','',25]);
    const repo=repository();
    await request(app(repo)).get('/capture/products/01300958?warehouse=&typeCode=P&customerCode=000001').expect(400);
    expect(repo.product).not.toHaveBeenCalled();
  });
  it('conserva la restricción de almacén México para un alta, separada de las lecturas', async () => {
    const c={execute:vi.fn().mockResolvedValueOnce([Array.from({length:7},()=>({engine:'InnoDB'}))])
      .mockResolvedValueOnce([[{id:2,code:'P',counter:21063,width:7}]])
      .mockResolvedValueOnce([[]]),beginTransaction:vi.fn(),rollback:vi.fn(),release:vi.fn(),commit:vi.fn()};
    pool.getConnection.mockResolvedValue(c);
    await expect(new LegacyMysqlOrderCaptureDataSource().create({...input,warehouse:'03'})).rejects.toMatchObject({code:'ORDER_CAPTURE_CONFLICT'});
    expect(c.execute.mock.calls.every(([sql]) => String(sql).startsWith('SELECT'))).toBe(true);
    expect(c.rollback).toHaveBeenCalledOnce();
  });
  it('no convierte cotizaciones surtidas ni asignadas', async () => {
    const c = { execute: vi.fn().mockResolvedValueOnce([Array.from({length:7},()=>({engine:'InnoDB'}))])
      .mockResolvedValueOnce([[{kind:4,warehouse:'01',authorized:0}]])
      .mockResolvedValueOnce([[{productId:13288,code:'01300958',quantity:1,fulfilled:0,assigned:1}]]),
      beginTransaction: vi.fn(), rollback: vi.fn(), release: vi.fn(), commit: vi.fn() };
    pool.getConnection.mockResolvedValue(c);
    await expect(new LegacyMysqlOrderCaptureDataSource().convertQuote(42)).rejects.toMatchObject({ code:'ORDER_CAPTURE_CONFLICT' });
    expect(c.execute.mock.calls.every(([sql])=>!String(sql).startsWith('UPDATE'))).toBe(true);
    expect(c.rollback).toHaveBeenCalledOnce();
  });
  it('revierte encabezado y acumulados si falla una partida; nunca confirma un alta parcial', async () => {
    const execute = vi.fn(async (sql: string) => {
      if (sql.includes('information_schema')) return [Array.from({length:7},()=>({engine:'InnoDB'}))];
      if (sql.includes('FROM FTIPMV')) return [[{id:2,code:'P',counter:21063,width:7,tax0:16,tax1:0,tax2:0}]];
      if (sql.startsWith('SELECT PESEQ')) return [[]];
      if (sql.includes('FROM FALMCAT')) return [[{code:'01'}]];
      if (sql.includes('FROM FCLI')) return [[{id:15331,code:'000001',termsDays:30,classification:'211'}]];
      if (sql.includes('FROM FSUCURSALES')) return [[]];
      if (sql.includes('FROM FAG')) return [[{code:'1202'}]];
      if (sql.includes('FROM FINV')) return [[{...product,taxCode:0,pesoCost:40,dollarCost:2}]];
      if (sql.includes('FROM FDESCTOS')) return [[]];
      if (sql.includes('FROM FALM')) return [[{stock:5,assigned:1}]];
      if (sql.startsWith('INSERT INTO FPENC')) return [{insertId:204820}];
      if (sql.includes('INSERT INTO FPLIN')) throw new Error('Simulated line failure');
      return [{affectedRows:1}];
    });
    const c = { execute, beginTransaction:vi.fn(),rollback:vi.fn(),release:vi.fn(),commit:vi.fn() };
    pool.getConnection.mockResolvedValue(c);
    await expect(new LegacyMysqlOrderCaptureDataSource().create(input)).rejects.toThrow('Simulated line failure');
    expect(execute.mock.calls.some(([sql])=>sql.startsWith('INSERT INTO FPENC'))).toBe(true);
    expect(execute.mock.calls.some(([sql])=>sql.startsWith('UPDATE FALM'))).toBe(true);
    expect(c.rollback).toHaveBeenCalledOnce(); expect(c.commit).not.toHaveBeenCalled(); expect(c.release).toHaveBeenCalledOnce();
  });
  it('informa permisos insuficientes sin exponer datos de la conexión', async () => {
    const c = { execute:vi.fn().mockResolvedValueOnce([Array.from({length:7},()=>({engine:'InnoDB'}))])
      .mockRejectedValueOnce({code:'ER_TABLEACCESS_DENIED_ERROR',sqlMessage:'private connection details'}),
      beginTransaction:vi.fn(),rollback:vi.fn(),release:vi.fn(),commit:vi.fn() };
    pool.getConnection.mockResolvedValue(c);
    await expect(new LegacyMysqlOrderCaptureDataSource().create(input)).rejects.toMatchObject({code:'ORDER_CAPTURE_WRITE_UNAVAILABLE',statusCode:503});
    expect(c.commit).not.toHaveBeenCalled();
  });
  it('guarda todas las partidas, usa el vínculo nuevo y serializa el folio en una sola transacción', async () => {
    const saved = Order.create({
      id:204820,number:'P021064',customerOrderNumber:'TEST',customer:{id:15331,code:'000001',name:'TEST'},
      documentKind:'quote',status:'',fulfilledAmount:0,branch:0,department:'',dates:{orderedAt:'2026-09-14',from:'2026-09-14',dueAt:'2026-09-14'},
      attention:'',termsDays:30,authorization:'',initial:false,warehouse:'01',currencyId:0,exchangeRate:0,
      minimumFulfillmentPercentage:0,observations:'',classifications:[],
      totals:{quantity:2,ordered:2,fulfilled:0,remaining:2,subtotal:118.1,discount:0,freight:0,insurance:0,other:0,tax:18.9,total:137},lines:[],
    });
    const read = vi.spyOn(LegacyMysqlOrdersDataSource.prototype,'findById').mockResolvedValue(saved);
    const execute = vi.fn(async (sql: string, _params?: unknown) => {
      if (sql.includes('information_schema')) return [Array.from({length:7},()=>({engine:'InnoDB'}))];
      if (sql.includes('FROM FTIPMV')) return [[{id:2,code:'P',counter:21063,width:7,tax0:16,tax1:0,tax2:0}]];
      if (sql.startsWith('SELECT PESEQ')) return [[]];
      if (sql.includes('FROM FALMCAT')) return [[{code:'01'}]];
      if (sql.includes('FROM FCLI')) return [[{id:15331,code:'000001',termsDays:30,classification:'211'}]];
      if (sql.includes('FROM FSUCURSALES')) return [[]];
      if (sql.includes('FROM FAG')) return [[{code:'1202'}]];
      if (sql.includes('FROM FINV')) return [[{...product,taxCode:0,pesoCost:40,dollarCost:2}]];
      if (sql.includes('FROM FDESCTOS')) return [[]];
      if (sql.includes('FROM FALM')) return [[{stock:5,assigned:1}]];
      if (sql.startsWith('INSERT INTO FPENC')) return [{insertId:204820}];
      return [{affectedRows:1}];
    });
    const c = { execute,beginTransaction:vi.fn(),rollback:vi.fn(),release:vi.fn(),commit:vi.fn() };
    pool.getConnection.mockResolvedValue(c);
    await expect(new LegacyMysqlOrderCaptureDataSource().create({...input,lines:[...input.lines,...input.lines]})).resolves.toBe(saved);
    expect(execute.mock.calls.filter(([sql])=>sql.includes('INSERT INTO FPLIN'))).toHaveLength(2);
    expect(execute.mock.calls.find(([sql])=>sql.startsWith('INSERT INTO FCOMENT'))?.[1]).toEqual([1000204820,'P021064','CIENTO TREINTA Y SIETE 00/100']);
    expect(execute.mock.calls.filter(([sql])=>sql.startsWith('UPDATE FTIPMV'))).toHaveLength(1);
    expect(read).toHaveBeenCalledWith(204820,c);
    expect(read.mock.invocationCallOrder[0]).toBeLessThan(c.commit.mock.invocationCallOrder[0]!);
    expect(c.commit).toHaveBeenCalledOnce(); expect(c.rollback).not.toHaveBeenCalled();
    const converted = vi.spyOn(LegacyMysqlOrdersDataSource.prototype,'findById').mockResolvedValue(saved);
    execute.mockImplementation(async (sql: string) => {
      if (sql.includes('information_schema')) return [Array.from({length:7},()=>({engine:'InnoDB'}))];
      return [[{kind:1,warehouse:'01',authorized:0}]];
    });
    execute.mockClear();
    await new LegacyMysqlOrderCaptureDataSource().convertQuote(204820);
    expect(converted).toHaveBeenCalled();
    expect(execute.mock.calls.every(([sql])=>sql.startsWith('SELECT'))).toBe(true);
  });
});
