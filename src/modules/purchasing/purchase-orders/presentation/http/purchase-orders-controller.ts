import type { RequestHandler, Response } from 'express';
import type { MysqlPurchaseOrderPrintReferences } from '../../infrastructure/datasources/mysql-purchase-order-print-references.js';
import { z } from 'zod';
import { documentBranchQuery } from '../../../../companies/presentation/http/document-branch-access.js';
import { requirePurchaseCapture } from '../../../shared/purchase-capture-access.js';
import { movementCodePattern } from '../../../../general-data/movement-types/domain/document-series.js';
import type { GetPurchaseOrderByNumber } from '../../application/use-cases/get-purchase-order-by-number.js';
import type { GetPurchaseOrderPanel } from '../../application/use-cases/get-purchase-order-panel.js';
import type { GetPurchaseOrder } from '../../application/use-cases/get-purchase-order.js';
import type { NavigatePurchaseOrder } from '../../application/use-cases/navigate-purchase-order.js';
import type { SearchPurchaseOrders } from '../../application/use-cases/search-purchase-orders.js';
import type { UpdatePurchaseOrderClassifications } from '../../application/use-cases/update-purchase-order-classifications.js';
import type { EditPurchaseOrder } from '../../application/use-cases/edit-purchase-order.js';
import type { CreatePurchaseOrder } from '../../application/use-cases/create-purchase-order.js';
import type { RemovePurchaseOrder } from '../../application/use-cases/remove-purchase-order.js';
import type { ConfirmPurchaseOrder } from '../../application/use-cases/confirm-purchase-order.js';
import type { ConvertPurchaseOrder } from '../../application/use-cases/convert-purchase-order.js';
import type { EditPurchaseOrderComments } from '../../application/use-cases/edit-purchase-order-comments.js';
import type { DuplicatePurchaseOrder } from '../../application/use-cases/duplicate-purchase-order.js';
import type { ChangePurchaseOrderColorSize } from '../../application/use-cases/change-purchase-order-color-size.js';
import type { SplitPurchaseOrder } from '../../application/use-cases/split-purchase-order.js';
import type { TransferPurchaseOrderBranch } from '../../application/use-cases/transfer-purchase-order-branch.js';
import type { EditPurchaseOrderPieces } from '../../application/use-cases/edit-purchase-order-pieces.js';
import type { ConfirmPurchaseOrderPieces } from '../../application/use-cases/confirm-purchase-order-pieces.js';
import { purchaseOrderColorSizeQuantityMin, purchaseOrderColorSizeQuantityMax } from '../../domain/datasources/purchase-order-color-size-change-data-source.js';
import type { AuthorizePurchaseOrder } from '../../application/use-cases/authorize-purchase-order.js';
import type { PurchaseOrderSupplierChangeMode } from '../../domain/datasources/purchase-order-supplier-change-data-source.js';
import { purchaseOrderAuthorizationLevels } from '../../domain/entities/purchase-order-authorization.js';
import type { PurchaseOrderPanelKey } from '../../domain/repositories/purchase-orders-repository.js';

const idParamsSchema = z.object({ purchaseOrderId: z.coerce.number().int().positive() });
const numberParamsSchema = z.object({ purchaseOrderNumber: z.string().trim().min(1).max(15) });
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const classificationSchema = z.object({
  current: z.array(z.string().max(16)).length(9),
  revision: z.number().int().min(0).max(2147483647),
}).strict();
const scaledNumber = (decimals: number) => z.number().refine((value) => {
  const scaled = value * 10 ** decimals;
  return Number.isSafeInteger(Math.round(scaled)) &&
    Math.abs(scaled - Math.round(scaled)) <= Math.max(1, Math.abs(scaled)) * Number.EPSILON * 4;
}, `Se esperan hasta ${decimals} decimales en un rango seguro.`);
const lineSchema = z.object({
  id: z.number().int().positive().nullable(),
  productCode: z.string().trim().max(13).toUpperCase(),
  quantity: scaledNumber(3),
  unit: z.string().trim().max(3).toUpperCase(),
  discount: scaledNumber(2),
  price: scaledNumber(5),
  branch: z.number().int().min(-2147483648).max(2147483647),
  pieces: z.string().max(1000),
}).strict();
const revisionSchema = z.object({
  revision: z.number().int().min(0).max(2147483647),
  legacyVersion: z.string().regex(/^[0-9a-f]{64}$/),
});
const removalSchema = revisionSchema.extend({ number: numberParamsSchema.shape.purchaseOrderNumber }).strict();
const confirmationSchema = revisionSchema.extend({ mode: z.enum(['confirm', 'unconfirm']) }).strict();
const conversionSchema = revisionSchema.extend({ target: z.enum(['order', 'quote']) }).strict();
const colorSizeChangeSchema = revisionSchema.extend({
  lineId: z.int().positive(),
  quantity: z.int().min(purchaseOrderColorSizeQuantityMin).max(purchaseOrderColorSizeQuantityMax),
}).strict();
const splitSchema = revisionSchema.extend({
  requestKey: z.uuid().toLowerCase(),
  lineIds: z.array(z.int().positive()).min(1),
}).strict();
const branchTransferSchema = revisionSchema.extend({
  requestKey: z.uuid().toLowerCase(),
  mode: z.enum(['divide', 'percentage']),
  sourceLineId: z.int().positive(),
  destinationNumber: numberParamsSchema.shape.purchaseOrderNumber.toUpperCase(),
  destinationRevision: revisionSchema.shape.revision,
  destinationLegacyVersion: revisionSchema.shape.legacyVersion,
  quantity: scaledNumber(3).refine((value) => value > 0, 'La cantidad debe ser mayor a cero.'),
  destinationBranch: z.int().min(0).max(255),
}).strict();
const piecesSchema = revisionSchema.extend({
  productCode: z.string().trim().min(1).max(36).toUpperCase(),
  entries: z.array(z.strictObject({
    id: z.int().positive().nullable(),
    serial: z.string().trim().max(30),
    quantity: scaledNumber(3),
  })),
}).strict();
const pieceImportSchema = revisionSchema.extend({
  entries: z.array(z.strictObject({
    productCode: piecesSchema.shape.productCode,
    serial: z.string().trim().max(30),
    quantity: scaledNumber(3).refine((value) => value > 0, 'La cantidad debe ser mayor a cero.'),
  })).min(1),
}).strict();
const commentsSchema = revisionSchema.extend({
  fields: z.strictObject({
    from: z.iso.date().nullable(),
    dueAt: z.iso.date().nullable(),
    terms: z.int().min(0).max(999),
    supplierOrderNumber: z.string().max(36).toUpperCase(),
    department: z.string().max(11).toUpperCase(),
    discountPercentages: z.tuple([scaledNumber(2), scaledNumber(2), scaledNumber(2)]),
    exchangeRate: scaledNumber(8),
    warehouse: z.string().max(6).toUpperCase(),
    currencyId: z.int().min(0).max(9),
    lines: z.tuple([z.string().max(100), z.string().max(100), z.string().max(100), z.string().max(140), z.string().max(3000)]),
    otherLabel: z.string().max(10),
    freight: scaledNumber(2),
    insurance: scaledNumber(2),
    other: scaledNumber(2),
    confirmedAt: z.iso.date().nullable(),
  }),
}).strict();
const authorizationSchema = revisionSchema.extend({
  level: z.enum(purchaseOrderAuthorizationLevels),
  direction: z.enum(['approve', 'revoke']),
  status: z.string().max(4),
  classificationRevision: z.number().int().min(0).max(2147483647),
}).strict();
const editSchema = revisionSchema.extend({
  removeZero: z.boolean(),
  lines: z.array(lineSchema),
}).strict();
const productQuery = z.object({ q: z.string().trim().min(1).max(60) });
const supplierCode = z.string().trim().min(1).max(20).toUpperCase();
const supplierRevision = z.number().int().min(0).max(2147483647);
const supplierActionSchema = authorizationSchema.pick({ revision: true, legacyVersion: true, classificationRevision: true })
  .extend({ supplierCode, supplierRevision }).strict();
const supplierChangeSchema = supplierActionSchema.extend({ supplierRevision: supplierRevision.default(0) });
const supplierSearchSchema = z.object({ code: supplierCode.optional(), name: z.string().trim().min(1).max(60).optional() })
  .refine(({ code, name }) => code !== undefined || name !== undefined, 'Ingresa el código o nombre del proveedor.');
const authorizationKey = (header?: string) => /^Bearer ([0-9a-f]{64})$/i.exec(header ?? '')?.[1];
const createDate = dateSchema.refine((date) => {
  const parsed = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(date);
}, 'Fecha inválida.');
const percentage = scaledNumber(2).refine((value) => value >= 0 && value <= 100, 'El porcentaje debe estar entre 0 y 100.');
const charge = scaledNumber(2).refine((value) => value >= 0, 'El importe debe ser mayor o igual a cero.');
const movementType = z.string().trim().toUpperCase().regex(movementCodePattern).optional();
const creationQuery = documentBranchQuery.extend({ movementType });
const createSchema = z.object({
  movementType,
  requestKey: z.string().uuid().toLowerCase(),
  supplierCode,
  supplierOrderNumber: z.string().trim().max(30).toUpperCase(),
  orderedAt: createDate, from: createDate, dueAt: createDate,
  warehouse: z.string().trim().min(1).max(10).toUpperCase(),
  agent: z.string().trim().max(9).toUpperCase(),
  discountPercentages: z.tuple([percentage, percentage, percentage]),
  taxPercentage: percentage,
  freight: charge, insurance: charge, other: charge,
  onAccount: charge,
  otherLabel: z.string().trim().max(40),
  lines: z.array(lineSchema.extend({
    id: z.null(),
    quantity: scaledNumber(3).refine((value) => value >= 0, 'La cantidad debe ser mayor o igual a cero.'),
    discount: percentage,
    price: scaledNumber(5).refine((value) => value >= 0, 'El precio debe ser mayor o igual a cero.'),
  })).min(1),
}).strict();
const duplicateSchema = revisionSchema.extend({
  requestKey: z.uuid().toLowerCase(),
  markedOnly: z.boolean(),
  fields: z.strictObject({
    supplierCode,
    percentage: scaledNumber(2).refine((value) => value > 0, 'El porcentaje debe ser mayor a cero.'),
    orderedAt: createDate,
    from: createDate.nullable(),
    supplierOrderNumber: z.string().trim().max(36).toUpperCase(),
    branchCode: z.string().trim().max(15).toUpperCase(),
  }),
}).strict();
const duplicateQuery = z.object({ markedOnly: z.enum(['true', 'false']).default('false').transform((value) => value === 'true') });
const searchSchema = z.object({
  q: z.string().trim().min(1).optional(),
  orderNumber: z.string().trim().min(1).max(15).optional(),
  supplierOrderNumber: z.string().trim().min(1).max(30).optional(),
  supplierCode: z.string().trim().min(1).max(20).optional(),
  orderedAt: dateSchema.optional(),
  dueAt: dateSchema.optional(),
  agent: z.string().trim().min(1).max(10).optional(),
  documentType: z.coerce.number().int().refine((value) => value === 2 || value === 5).optional(),
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().positive().max(100).default(25),
});

export class PurchaseOrdersController {
  constructor(
    private readonly getPurchaseOrder: GetPurchaseOrder,
    private readonly getByNumber: GetPurchaseOrderByNumber,
    private readonly searchPurchaseOrders: SearchPurchaseOrders,
    private readonly navigatePurchaseOrder: NavigatePurchaseOrder,
    private readonly getPanel: GetPurchaseOrderPanel,
    private readonly updateClassifications: UpdatePurchaseOrderClassifications,
    private readonly editOrder: EditPurchaseOrder,
    private readonly createOrder: CreatePurchaseOrder,
    private readonly removeOrder: RemovePurchaseOrder,
    private readonly confirmOrder: ConfirmPurchaseOrder,
    private readonly authorizeOrder: AuthorizePurchaseOrder,
    private readonly convertOrder: ConvertPurchaseOrder,
    private readonly editComments: EditPurchaseOrderComments,
    private readonly duplicateOrder: DuplicatePurchaseOrder,
    private readonly changeColorSize: ChangePurchaseOrderColorSize,
    private readonly splitOrder: SplitPurchaseOrder,
    private readonly transferBranch: TransferPurchaseOrderBranch,
    private readonly editPieces: EditPurchaseOrderPieces,
    private readonly confirmPieces: ConfirmPurchaseOrderPieces,
    private readonly printReferences: MysqlPurchaseOrderPrintReferences,
  ) {}

  print = (confirmed: boolean): RequestHandler => async (request, response, next) => {
    try {
      const { purchaseOrderId } = idParamsSchema.parse(request.params);
      response.json({ data: await this.printReferences.execute(purchaseOrderId, confirmed) });
    } catch (error) { next(error); }
  };

  labels: RequestHandler = async (request, response, next) => {
    try {
      const { purchaseOrderId } = idParamsSchema.parse(request.params);
      response.json({ data: await this.printReferences.labels(purchaseOrderId) });
    } catch (error) { next(error); }
  };

  importPieces: RequestHandler = async (request, response, next) => {
    try {
      const { purchaseOrderId } = idParamsSchema.parse(request.params);
      response.json({ data: await this.editPieces.importPieces(purchaseOrderId, pieceImportSchema.parse(request.body)) });
    } catch (error) { next(error); }
  };

  search: RequestHandler = async (request, response, next) => {
    try {
      const query = searchSchema.parse(request.query);
      response.json(await this.searchPurchaseOrders.execute({
        ...(query.q === undefined ? {} : { query: query.q }),
        ...(query.orderNumber === undefined ? {} : { orderNumber: query.orderNumber }),
        ...(query.supplierOrderNumber === undefined ? {} : { supplierOrderNumber: query.supplierOrderNumber }),
        ...(query.supplierCode === undefined ? {} : { supplierCode: query.supplierCode }),
        ...(query.orderedAt === undefined ? {} : { orderedAt: query.orderedAt }),
        ...(query.dueAt === undefined ? {} : { dueAt: query.dueAt }),
        ...(query.agent === undefined ? {} : { agent: query.agent }),
        ...(query.documentType === undefined ? {} : { documentType: query.documentType }),
        page: query.page,
        pageSize: query.pageSize,
      }));
    } catch (error) { next(error); }
  };

  getById: RequestHandler = async (request, response, next) => {
    try {
      const { purchaseOrderId } = idParamsSchema.parse(request.params);
      response.json({ data: await this.getPurchaseOrder.execute(purchaseOrderId) });
    } catch (error) { next(error); }
  };

  getByNumberHandler: RequestHandler = async (request, response, next) => {
    try {
      const { purchaseOrderNumber } = numberParamsSchema.parse(request.params);
      response.json({ data: await this.getByNumber.execute(purchaseOrderNumber) });
    } catch (error) { next(error); }
  };

  previous: RequestHandler = async (request, response, next) => {
    try {
      const { purchaseOrderId } = idParamsSchema.parse(request.params);
      response.json({ data: await this.navigatePurchaseOrder.execute(purchaseOrderId, 'previous') });
    } catch (error) { next(error); }
  };

  next: RequestHandler = async (request, response, next) => {
    try {
      const { purchaseOrderId } = idParamsSchema.parse(request.params);
      response.json({ data: await this.navigatePurchaseOrder.execute(purchaseOrderId, 'next') });
    } catch (error) { next(error); }
  };

  panel = (key: PurchaseOrderPanelKey): RequestHandler => async (request, response, next) => {
    try {
      const { purchaseOrderId } = idParamsSchema.parse(request.params);
      response.json(await this.getPanel.execute(purchaseOrderId, key));
    } catch (error) { next(error); }
  };

  classify: RequestHandler = async (request, response, next) => {
    try {
      const { purchaseOrderId } = idParamsSchema.parse(request.params);
      response.json(await this.updateClassifications.execute(purchaseOrderId, classificationSchema.parse(request.body)));
    } catch (error) { next(error); }
  };

  getEditor: RequestHandler = async (request, response, next) => {
    try {
      const { purchaseOrderId } = idParamsSchema.parse(request.params);
      response.json({ data: await this.editOrder.get(purchaseOrderId) });
    } catch (error) { next(error); }
  };

  searchEditorProducts: RequestHandler = async (request, response, next) => {
    try {
      const { purchaseOrderId } = idParamsSchema.parse(request.params);
      const { q } = productQuery.parse(request.query);
      response.json({ data: await this.editOrder.products(purchaseOrderId, q) });
    } catch (error) { next(error); }
  };

  saveEdition: RequestHandler = async (request, response, next) => {
    try {
      const { purchaseOrderId } = idParamsSchema.parse(request.params);
      response.json({ data: await this.editOrder.save(purchaseOrderId, editSchema.parse(request.body)) });
    } catch (error) { next(error); }
  };

  getCreation: RequestHandler = async (request, response, next) => {
    try {
      const query = creationQuery.parse(request.query);
      await requirePurchaseCapture(query.companyId, 'order', response);
      response.json({ data: await this.createOrder.get(query.companyId, query.movementType) });
    } catch (error) { next(error); }
  };

  searchCreationSuppliers: RequestHandler = async (request, response, next) => {
    try {
      const { q, companyId, movementType } = creationQuery.extend(productQuery.shape).parse(request.query);
      await requirePurchaseCapture(companyId, 'order', response);
      response.json({ data: await this.createOrder.suppliers(q, companyId, movementType) });
    } catch (error) { next(error); }
  };

  searchCreationProducts: RequestHandler = async (request, response, next) => {
    try {
      const { q, supplierCode: code, companyId } = documentBranchQuery.extend({ ...productQuery.shape, supplierCode }).parse(request.query);
      await requirePurchaseCapture(companyId, 'order', response);
      response.json({ data: await this.createOrder.products(code, q) });
    } catch (error) { next(error); }
  };

  create: RequestHandler = async (request, response, next) => {
    try {
      const { companyId } = documentBranchQuery.parse(request.query);
      const { movementType, ...input } = createSchema.parse(request.body);
      const actor = await requirePurchaseCapture(companyId, 'order', response);
      response.status(201).json({ data: await this.createOrder.save(
        { ...input, ...(movementType ? { movementType } : {}) }, companyId, actor?.id,
      ) });
    }
    catch (error) { next(error); }
  };

  getRemoval: RequestHandler = async (request, response, next) => {
    try {
      const { purchaseOrderId } = idParamsSchema.parse(request.params);
      response.json({ data: await this.removeOrder.get(purchaseOrderId) });
    } catch (error) { next(error); }
  };

  remove: RequestHandler = async (request, response, next) => {
    try {
      const { purchaseOrderId } = idParamsSchema.parse(request.params);
      response.json({ data: await this.removeOrder.execute(purchaseOrderId, removalSchema.parse(request.body)) });
    } catch (error) { next(error); }
  };

  getConfirmation: RequestHandler = async (request, response, next) => {
    try {
      const { purchaseOrderId } = idParamsSchema.parse(request.params);
      response.json({ data: await this.confirmOrder.get(purchaseOrderId) });
    } catch (error) { next(error); }
  };

  confirm: RequestHandler = async (request, response, next) => {
    try {
      const { purchaseOrderId } = idParamsSchema.parse(request.params);
      response.json({ data: await this.confirmOrder.execute(purchaseOrderId, confirmationSchema.parse(request.body)) });
    } catch (error) { next(error); }
  };

  getAuthorization: RequestHandler = async (request, response, next) => {
    try {
      const { purchaseOrderId } = idParamsSchema.parse(request.params);
      response.set('Cache-Control', 'no-store');
      response.json({ data: await this.authorizeOrder.get(purchaseOrderId) });
    } catch (error) { next(error); }
  };

  getConversion: RequestHandler = async (request, response, next) => {
    try {
      const { purchaseOrderId } = idParamsSchema.parse(request.params);
      response.set('Cache-Control', 'no-store').json({ data: await this.convertOrder.get(purchaseOrderId) });
    } catch (error) { next(error); }
  };

  convert: RequestHandler = async (request, response, next) => {
    try {
      const { purchaseOrderId } = idParamsSchema.parse(request.params);
      response.json({ data: await this.convertOrder.execute(purchaseOrderId, conversionSchema.parse(request.body)) });
    } catch (error) { next(error); }
  };

  getCommentsEditor: RequestHandler = async (request, response, next) => {
    try {
      const { purchaseOrderId } = idParamsSchema.parse(request.params);
      response.set('Cache-Control', 'no-store').json({ data: await this.editComments.get(purchaseOrderId) });
    } catch (error) { next(error); }
  };

  saveComments: RequestHandler = async (request, response, next) => {
    try {
      const { purchaseOrderId } = idParamsSchema.parse(request.params);
      response.json({ data: await this.editComments.execute(purchaseOrderId, commentsSchema.parse(request.body)) });
    } catch (error) { next(error); }
  };

  private async requireCaptureForOrder(id: number, response: Response) {
    const order = await this.getPurchaseOrder.execute(id);
    return requirePurchaseCapture(order.companyId ?? 1, 'order', response);
  }

  getDuplicate: RequestHandler = async (request, response, next) => {
    try {
      const { purchaseOrderId } = idParamsSchema.parse(request.params);
      const { markedOnly } = duplicateQuery.parse(request.query);
      await this.requireCaptureForOrder(purchaseOrderId, response);
      response.set('Cache-Control', 'no-store').json({ data: await this.duplicateOrder.get(purchaseOrderId, markedOnly) });
    } catch (error) { next(error); }
  };

  duplicate: RequestHandler = async (request, response, next) => {
    try {
      const { purchaseOrderId } = idParamsSchema.parse(request.params);
      const actor = await this.requireCaptureForOrder(purchaseOrderId, response);
      response.status(201).json({ data: await this.duplicateOrder.execute(purchaseOrderId, duplicateSchema.parse(request.body), actor?.id) });
    } catch (error) { next(error); }
  };

  getColorSizeEditor: RequestHandler = async (request, response, next) => {
    try {
      const { purchaseOrderId } = idParamsSchema.parse(request.params);
      response.set('Cache-Control', 'no-store').json({ data: await this.changeColorSize.get(purchaseOrderId) });
    } catch (error) { next(error); }
  };

  saveColorSize: RequestHandler = async (request, response, next) => {
    try {
      const { purchaseOrderId } = idParamsSchema.parse(request.params);
      response.json({ data: await this.changeColorSize.execute(purchaseOrderId, colorSizeChangeSchema.parse(request.body)) });
    } catch (error) { next(error); }
  };

  getSplit: RequestHandler = async (request, response, next) => {
    try {
      const { purchaseOrderId } = idParamsSchema.parse(request.params);
      await this.requireCaptureForOrder(purchaseOrderId, response);
      response.set('Cache-Control', 'no-store').json({ data: await this.splitOrder.get(purchaseOrderId) });
    } catch (error) { next(error); }
  };

  split: RequestHandler = async (request, response, next) => {
    try {
      const { purchaseOrderId } = idParamsSchema.parse(request.params);
      const actor = await this.requireCaptureForOrder(purchaseOrderId, response);
      response.status(201).json({ data: await this.splitOrder.execute(purchaseOrderId, splitSchema.parse(request.body), actor?.id) });
    } catch (error) { next(error); }
  };

  getBranchTransfer: RequestHandler = async (request, response, next) => {
    try {
      const { purchaseOrderId } = idParamsSchema.parse(request.params);
      response.set('Cache-Control', 'no-store').json({ data: await this.transferBranch.get(purchaseOrderId) });
    } catch (error) { next(error); }
  };

  saveBranchTransfer: RequestHandler = async (request, response, next) => {
    try {
      const { purchaseOrderId } = idParamsSchema.parse(request.params);
      response.json({ data: await this.transferBranch.execute(purchaseOrderId, branchTransferSchema.parse(request.body)) });
    } catch (error) { next(error); }
  };

  getPiecesEditor: RequestHandler = async (request, response, next) => {
    try {
      const { purchaseOrderId } = idParamsSchema.parse(request.params);
      response.set('Cache-Control', 'no-store').json({ data: await this.editPieces.get(purchaseOrderId) });
    } catch (error) { next(error); }
  };

  savePieces: RequestHandler = async (request, response, next) => {
    try {
      const { purchaseOrderId } = idParamsSchema.parse(request.params);
      response.json({ data: await this.editPieces.execute(purchaseOrderId, piecesSchema.parse(request.body)) });
    } catch (error) { next(error); }
  };

  getPieceConfirmation: RequestHandler = async (request, response, next) => {
    try {
      const { purchaseOrderId } = idParamsSchema.parse(request.params);
      response.set('Cache-Control', 'no-store').json({ data: await this.confirmPieces.get(purchaseOrderId) });
    } catch (error) { next(error); }
  };

  savePieceConfirmation: RequestHandler = async (request, response, next) => {
    try {
      const { purchaseOrderId } = idParamsSchema.parse(request.params);
      response.json({ data: await this.confirmPieces.execute(purchaseOrderId, revisionSchema.strict().parse(request.body)) });
    } catch (error) { next(error); }
  };

  authorize: RequestHandler = async (request, response, next) => {
    try {
      const { purchaseOrderId } = idParamsSchema.parse(request.params);
      const key = authorizationKey(request.header('authorization'));
      response.set('Cache-Control', 'no-store');
      response.json({ data: await this.authorizeOrder.execute(purchaseOrderId, authorizationSchema.parse(request.body), key) });
    } catch (error) { next(error); }
  };

  searchAuthorizationSuppliers: RequestHandler = async (request, response, next) => {
    try {
      const filters = supplierSearchSchema.parse(request.query);
      response.json({ data: await this.authorizeOrder.searchSuppliers(filters) });
    } catch (error) { next(error); }
  };

  getSupplierAction: RequestHandler = async (request, response, next) => {
    try {
      const { purchaseOrderId } = idParamsSchema.parse(request.params);
      response.set('Cache-Control', 'no-store');
      response.json({ data: await this.authorizeOrder.getSupplierAction(purchaseOrderId) });
    } catch (error) { next(error); }
  };

  changeSupplier = (mode: PurchaseOrderSupplierChangeMode): RequestHandler => async (request, response, next) => {
    try {
      const { purchaseOrderId } = idParamsSchema.parse(request.params);
      const body = (mode === 'action' ? supplierActionSchema : supplierChangeSchema).parse(request.body);
      response.set('Cache-Control', 'no-store');
      response.json({ data: await this.authorizeOrder.changeSupplier(purchaseOrderId, body,
        authorizationKey(request.header('authorization')), mode) });
    } catch (error) { next(error); }
  };
}
