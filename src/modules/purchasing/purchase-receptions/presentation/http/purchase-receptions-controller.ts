import type { RequestHandler } from 'express';
import { z } from 'zod';
import { requirePurchaseCapture } from '../../../shared/purchase-capture-access.js';
import { NotFoundError } from '../../../../../shared/domain/errors/not-found-error.js';
import type { CreatePurchaseReception } from '../../application/use-cases/create-purchase-reception.js';
import type { GetPurchaseReceptionByNumber } from '../../application/use-cases/get-purchase-reception-by-number.js';
import type { GetPurchaseReceptionPanel } from '../../application/use-cases/get-purchase-reception-panel.js';
import type { GetPurchaseReception } from '../../application/use-cases/get-purchase-reception.js';
import type { NavigatePurchaseReception } from '../../application/use-cases/navigate-purchase-reception.js';
import type { SearchPurchaseReceptions } from '../../application/use-cases/search-purchase-receptions.js';
import type { PurchaseReceptionPanelKey } from '../../domain/repositories/purchase-receptions-repository.js';

const idParamsSchema = z.object({ purchaseReceptionId: z.coerce.number().int().positive() });
const numberParamsSchema = z.object({ purchaseReceptionNumber: z.string().trim().min(1).max(15) });
const dateSchema = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);
const orderNumberSchema = z.string().trim().min(1).max(15).toUpperCase();
const receiveSchema = z.strictObject({
  orderNumber: orderNumberSchema,
  requestKey: z.uuid(),
  revision: z.int().nonnegative(),
  legacyVersion: z.string().regex(/^[0-9a-f]{64}$/),
  receivedAt: z.iso.date(),
  warehouse: z.string().trim().min(1).max(10).toUpperCase(),
  supplierReference: z.string().trim().max(30).toUpperCase(),
  retireCompletedOrder: z.boolean().optional(),
  pedimento: z.strictObject({
    number: z.string().trim().min(1).max(15),
    date: z.iso.date().nullable(),
    customsOffice: z.string().trim().max(25),
    incrementables: z.number().nonnegative().max(999999999999.99).multipleOf(0.01),
  }).optional(),
  lines: z.array(z.strictObject({
    orderLineId: z.int().positive(),
    quantity: z.number().positive(),
  })).min(1),
});
const searchSchema = z.object({
  q: z.string().trim().min(1).optional(),
  documentNumber: z.string().trim().min(1).max(15).optional(),
  receivedAt: dateSchema.optional(),
  orderNumber: z.string().trim().min(1).max(15).optional(),
  supplierReference: z.string().trim().min(1).max(30).optional(),
  deliveryNote: z.string().trim().min(1).max(30).optional(),
  folio: z.string().trim().min(1).max(30).optional(),
  supplierCode: z.string().trim().min(1).max(20).optional(),
  warehouse: z.string().trim().min(1).max(10).optional(),
  page: z.coerce.number().int().positive().default(1),
  pageSize: z.coerce.number().int().positive().max(100).default(25),
});

export class PurchaseReceptionsController {
  constructor(
    private readonly getReception: GetPurchaseReception,
    private readonly getByNumber: GetPurchaseReceptionByNumber,
    private readonly searchReceptions: SearchPurchaseReceptions,
    private readonly navigateReception: NavigatePurchaseReception,
    private readonly getPanel: GetPurchaseReceptionPanel,
    private readonly createReception: CreatePurchaseReception,
    private readonly lookupOrder: (number: string) => Promise<{ id: number; companyId?: number } | number | undefined>,
  ) {}

  private async order(orderNumber: string) {
    const order = await this.lookupOrder(orderNumber);
    if (!order) throw new NotFoundError('Orden de compra para recibir');
    return typeof order === 'number' ? { id: order, companyId: 1 } : { id: order.id, companyId: order.companyId ?? 1 };
  }

  prepare: RequestHandler = async (request, response, next) => {
    try {
      const number = orderNumberSchema.parse(request.query.orderNumber);
      const order = await this.order(number);
      await requirePurchaseCapture(order.companyId, 'reception', response);
      response.json({ data: await this.createReception.get(order.companyId, order.id) });
    } catch (error) { next(error); }
  };

  create: RequestHandler = async (request, response, next) => {
    try {
      const { orderNumber, pedimento, retireCompletedOrder, ...fields } = receiveSchema.parse(request.body);
      const order = await this.order(orderNumber);
      const actor = await requirePurchaseCapture(order.companyId, 'reception', response);
      const result = await this.createReception.save({
        companyId: order.companyId, userId: actor?.legacyId ?? 0, ...(actor ? { webUserId: actor.id } : {}),
      }, order.id, {
        ...fields,
        ...(pedimento === undefined ? {} : { pedimento }),
        ...(retireCompletedOrder === undefined ? {} : { retireCompletedOrder }),
      });
      response.status(201).json({ data: result });
    } catch (error) { next(error); }
  };

  search: RequestHandler = async (request, response, next) => {
    try {
      const query = searchSchema.parse(request.query);
      response.json(await this.searchReceptions.execute({
        ...(query.q === undefined ? {} : { query: query.q }),
        ...(query.documentNumber === undefined ? {} : { documentNumber: query.documentNumber }),
        ...(query.receivedAt === undefined ? {} : { receivedAt: query.receivedAt }),
        ...(query.orderNumber === undefined ? {} : { orderNumber: query.orderNumber }),
        ...(query.supplierReference === undefined ? {} : { supplierReference: query.supplierReference }),
        ...(query.deliveryNote === undefined ? {} : { deliveryNote: query.deliveryNote }),
        ...(query.folio === undefined ? {} : { folio: query.folio }),
        ...(query.supplierCode === undefined ? {} : { supplierCode: query.supplierCode }),
        ...(query.warehouse === undefined ? {} : { warehouse: query.warehouse }),
        page: query.page,
        pageSize: query.pageSize,
      }));
    } catch (error) { next(error); }
  };

  getById: RequestHandler = async (request, response, next) => {
    try {
      const { purchaseReceptionId } = idParamsSchema.parse(request.params);
      response.json({ data: await this.getReception.execute(purchaseReceptionId) });
    } catch (error) { next(error); }
  };

  getByNumberHandler: RequestHandler = async (request, response, next) => {
    try {
      const { purchaseReceptionNumber } = numberParamsSchema.parse(request.params);
      response.json({ data: await this.getByNumber.execute(purchaseReceptionNumber) });
    } catch (error) { next(error); }
  };

  previous: RequestHandler = async (request, response, next) => {
    try {
      const { purchaseReceptionId } = idParamsSchema.parse(request.params);
      response.json({ data: await this.navigateReception.execute(purchaseReceptionId, 'previous') });
    } catch (error) { next(error); }
  };

  next: RequestHandler = async (request, response, next) => {
    try {
      const { purchaseReceptionId } = idParamsSchema.parse(request.params);
      response.json({ data: await this.navigateReception.execute(purchaseReceptionId, 'next') });
    } catch (error) { next(error); }
  };

  panel = (key: PurchaseReceptionPanelKey): RequestHandler => async (request, response, next) => {
    try {
      const { purchaseReceptionId } = idParamsSchema.parse(request.params);
      response.json(await this.getPanel.execute(purchaseReceptionId, key));
    } catch (error) { next(error); }
  };
}
