import { Router, type Response } from 'express';
import { z } from 'zod';
import { env } from '../../../config/env.js';
import { requireDocumentBranch } from '../../companies/presentation/http/document-branch-access.js';
import { behaviorFlag, lineDiscountBehaviorPosition } from '../../general-data/behaviors/domain/behavior.js';
import { readMysqlBehaviorFlags } from '../../general-data/behaviors/infrastructure/datasources/mysql-behaviors.js';
import { salesDiscountBehavior } from '../../general-data/behaviors/infrastructure/datasources/postgres-behaviors.js';
import type { WebIdentity } from '../../general-data/users/domain/user-directory.js';
import { sessionRequired } from '../../general-data/users/infrastructure/postgres-web-access.js';
import { NotFoundError } from '../../../shared/domain/errors/not-found-error.js';
import { customerScope } from '../../../shared/infrastructure/http/customer-scope.js';
import { CaptureOrder } from './application/use-cases/capture-order.js';
import { HybridOrdersDataSource } from './infrastructure/datasources/hybrid-orders-data-source.js';
import { LegacyMysqlOrderReferenceDataSource } from './infrastructure/datasources/legacy-mysql-order-reference-data-source.js';
import { webAccess } from '../../general-data/users/users-module.js';
import { PostgresOrderOverlayDataSource } from './infrastructure/datasources/postgres-order-overlay-data-source.js';
import { OrderCaptureRepositoryImpl } from './infrastructure/repositories/order-capture-repository-impl.js';
import { createOrderCaptureRouter } from './presentation/http/order-capture-router.js';
import { CreateOrder } from './application/use-cases/create-order.js';
import { DeleteOrder } from './application/use-cases/delete-order.js';
import { GetOrder } from './application/use-cases/get-order.js';
import { GetOrderByNumber } from './application/use-cases/get-order-by-number.js';
import { GetOrderPanel } from './application/use-cases/get-order-panel.js';
import { NavigateOrder } from './application/use-cases/navigate-order.js';
import { SearchOrders } from './application/use-cases/search-orders.js';
import { UpdateOrder } from './application/use-cases/update-order.js';
import { LegacyMysqlOrderPanelsDataSource } from './infrastructure/datasources/legacy-mysql-order-panels-data-source.js';
import { LegacyMysqlOrdersDataSource } from './infrastructure/datasources/legacy-mysql-orders-data-source.js';
import { OrderPanelsRepositoryImpl } from './infrastructure/repositories/order-panels-repository-impl.js';
import { OrdersRepositoryImpl } from './infrastructure/repositories/orders-repository-impl.js';
import { OrdersController } from './presentation/http/orders-controller.js';
import { createOrdersRouter } from './presentation/http/orders-routes.js';
import type { OrdersDataSource } from './domain/datasources/orders-data-source.js';
import type { OrderCaptureDataSource } from './domain/datasources/order-capture-data-source.js';
import type { OrderPanelsDataSource } from './domain/datasources/order-panels-data-source.js';
import { createOrderDuplicateRouter } from './presentation/http/order-duplicate-router.js';
import type { OrderDuplicateDataSource } from './domain/datasources/order-duplicate-data-source.js';
import type { OrderAuthorizationAccess } from './domain/datasources/order-authorization-access.js';

const pilot = {
  enabled: Boolean(env.MEXICO_WEB_SALES_SERIES || env.MEXICO_WEB_SALES_OMNIS_SERIES || env.MEXICO_WEB_SALES_FOLIO_PREFIX),
  async discountsLocked() {
    const settings = await salesDiscountBehavior.load();
    return settings.override ?? (behaviorFlag(await readMysqlBehaviorFlags(), lineDiscountBehaviorPosition) === true);
  },
};

async function requirePilotCapture(response: Response) {
  requireDocumentBranch(1, response);
  const user = response.locals.webIdentity as WebIdentity | undefined;
  if (!user) throw sessionRequired();
  await webAccess.requireMexicoSalesCapture(user);
  return { webUserId: user.id, ...(user.legacyId ? { userId: user.legacyId } : {}),
    userName: user.name, userIdentification: user.identification };
}

export const createOrdersModule = (source: OrdersDataSource & OrderCaptureDataSource & OrderPanelsDataSource & OrderDuplicateDataSource =
  new HybridOrdersDataSource(new LegacyMysqlOrdersDataSource(), new PostgresOrderOverlayDataSource(),
    new LegacyMysqlOrderReferenceDataSource(), new LegacyMysqlOrderPanelsDataSource(), pilot),
  authorizationAccess: OrderAuthorizationAccess = { verify: token => webAccess.orderActor(token) }): Router => {
  const repository = new OrdersRepositoryImpl(source);
  const panelsRepository = new OrderPanelsRepositoryImpl(source);
  const controller = new OrdersController(
    new GetOrder(repository), new GetOrderByNumber(repository),
    new SearchOrders(repository), new NavigateOrder(repository),
    new CreateOrder(repository), new UpdateOrder(repository), new DeleteOrder(repository),
    new GetOrderPanel(panelsRepository),
  );
  const router = Router();
  router.use(async (request, response, next) => {
    const path = decodeURIComponent(request.path).toLowerCase().replace(/\/+$/, '');
    const id = Number(/^\/(\d+)(?:\/|$)/.exec(path)?.[1]);
    const scoped = Boolean(customerScope.getStore());
    const authorization = request.method === 'POST' && path.endsWith('/actions/authorization');
    const changesDocument = request.method === 'PATCH' || request.method === 'DELETE' ||
      (request.method === 'POST' && /\/actions\/(quote-conversion|assignment)$/.test(path));
    const checkPilot = id >= 5_000_000_000 && (authorization || changesDocument);
    if (Number.isSafeInteger(id) && id > 0 && (scoped || checkPilot)) {
      const order = (await source.findById(id))?.toPrimitives();
      if (!order && scoped) throw new NotFoundError('Pedido');
      if (checkPilot && order?.webSalesPilot) {
        if (authorization) requireDocumentBranch(1, response);
        else response.locals.orderCaptureActor = await requirePilotCapture(response);
      }
    }
    next();
  });
  router.get('/:orderId/capture-rules', async (request, response) => {
    const id = z.coerce.number().int().positive().parse(request.params.orderId);
    const order = (await source.findById(id))?.toPrimitives();
    if (!order) throw new NotFoundError('Pedido');
    const mexico = (order.companyId ?? 1) === 1;
    response.json({ data: { blockLineDiscount: mexico && (pilot.enabled || Boolean(order.webSalesPilot))
      && await pilot.discountsLocked() } });
  });
  const captureAccess = pilot.enabled ? requirePilotCapture : undefined;
  router.use(createOrderCaptureRouter(new CaptureOrder(new OrderCaptureRepositoryImpl(source), authorizationAccess), captureAccess));
  router.use(createOrderDuplicateRouter(source, captureAccess));
  router.use(createOrdersRouter(controller));
  return router;
};
