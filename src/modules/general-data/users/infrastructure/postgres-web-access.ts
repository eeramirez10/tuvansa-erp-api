import { randomUUID } from 'node:crypto';
import { env } from '../../../../config/env.js';
import { ApplicationError } from '../../../../shared/domain/errors/application-error.js';
import { connectPostgres, type PostgresClient, type PostgresConnectionFactory } from '../../../../shared/infrastructure/database/postgres-pool.js';
import { migratePostgres, webAccessMigrations } from '../../../../shared/infrastructure/datasources/postgres-schema.js';
import { companyPermission, movementCatalogPermission, movementPermissions } from '../../movement-types/domain/movement-type.js';
import { companyActions, companyActionPermissions } from '../../company/domain/company-settings.js';
import { catalogCapabilities, catalogPermissionKeys } from '../../catalogs/domain/catalog.js';
import { behaviorPermission } from '../../behaviors/domain/behavior.js';
import {
  accessGroups, bankCheckPrintPermission, duplicatePolicyLiabilityPermission, effectiveUserSettings, generalDataPermission, invoiceTransferPermission, salesOrderPermission, userCatalogPermission, webIdentificationPattern,
  mexicoPurchaseCapturePermissions, mexicoSalesCapturePermission, truckSettlementPermission, type MexicoPurchaseCapture,
  type DirectoryUser, type DirectoryUserDetail, type LegacyUserDirectory, type NativeUser, type PermissionChange,
  userActionPermissions, type UserAction, type UserProfile, type UserSettings, type WebIdentity,
} from '../domain/user-directory.js';
import { webSessionLifetimeSeconds } from '../domain/web-session.js';
import { hashPassword, newToken, tokenDigest, verifyPassword } from './web-credentials.js';

const requiredCatalog = [generalDataPermission, userCatalogPermission];
const identification = (value: string) => value.trim().toLowerCase();
const legacyKey = (id: number) => `g-${id}`;
const stale = () => new ApplicationError('El registro cambió. Vuelve a consultarlo antes de guardar.', 'WEB_ACCESS_STALE', 409);
const invalidCredentials = () => new ApplicationError('Identificación o contraseña incorrecta.', 'WEB_LOGIN_INVALID', 401);
export const sessionRequired = () => new ApplicationError('Inicia sesión para continuar.', 'WEB_SESSION_REQUIRED', 401);
const catalogDenied = () => new ApplicationError('Tu usuario no tiene acceso al catálogo de Usuarios.', 'WEB_USERS_FORBIDDEN', 403);
const ensureUserAction = (allowed: boolean) => {
  if (!allowed) throw new ApplicationError('Tu grupo no tiene permiso para esta acción de Usuarios.', 'WEB_USER_ACTION_FORBIDDEN', 403);
};

type UserRow = {
  id: string; legacyId: number | null; identification: string; name: string | null; group: number | null;
  active: boolean; administrator: boolean; password: string | null; revision: number;
  settings: Partial<UserSettings>;
};
type GroupRow = { revision: number };
const userColumns = 'id, legacy_id AS "legacyId", identification, name, group_id AS "group", active, administrator, password_hash AS password, revision, settings';

function directoryUser(row?: UserRow, native?: NativeUser): DirectoryUser {
  const legacyActive = native?.active ?? null;
  const active = row?.active ?? native?.active ?? false;
  return {
    id: row?.id ?? legacyKey(native!.legacyId),
    legacyId: native?.legacyId ?? row?.legacyId ?? null,
    legacyIdentification: native?.identification ?? null,
    identification: row?.identification ?? native?.identification ?? '',
    name: row?.name ?? native?.name ?? '',
    group: row?.group ?? native?.group ?? -1,
    shared: native?.shared ?? false,
    active, legacyActive, administrator: row?.administrator ?? false, revision: row?.revision ?? 0,
    configured: Boolean(row?.password), effectiveActive: active && (row?.legacyId ? legacyActive === true : legacyActive !== false),
  };
}

export class PostgresWebAccess {
  private initialization: Promise<void> | undefined;

  constructor(private readonly native: LegacyUserDirectory, private readonly connect: PostgresConnectionFactory = connectPostgres,
    private readonly qaMovementTypeRemoval = env.NODE_ENV !== 'production' && env.QA_MOVEMENT_TYPE_REMOVAL) {}

  private async useClient<T>(work: (client: PostgresClient) => Promise<T>): Promise<T> {
    let client: PostgresClient | undefined;
    try {
      client = await this.connect();
      return await work(client);
    } catch (error) {
      if (error instanceof ApplicationError) throw error;
      throw Object.assign(new ApplicationError('No se pudo consultar el acceso web. Vuelve a intentar.',
        'WEB_ACCESS_UNAVAILABLE', 503), { cause: error });
    } finally {
      client?.release();
    }
  }

  private async connection<T>(work: (client: PostgresClient) => Promise<T>): Promise<T> {
    this.initialization ??= this.useClient(client => migratePostgres(client, webAccessMigrations)).catch(error => {
      this.initialization = undefined;
      throw error;
    });
    await this.initialization;
    return this.useClient(work);
  }

  private transaction<T>(work: (client: PostgresClient) => Promise<T>) {
    return this.connection(async client => {
      await client.query('BEGIN');
      try {
        const result = await work(client);
        await client.query('COMMIT');
        return result;
      } catch (error) {
        await client.query('ROLLBACK');
        throw error;
      }
    });
  }

  private async getUser(client: PostgresClient, id: string, lock = false) {
    return (await client.query<UserRow>(`SELECT ${userColumns} FROM tuvansa.web_users WHERE id=$1 ${lock ? 'FOR UPDATE' : ''}`, [id])).rows[0];
  }

  private async identity(row?: UserRow): Promise<WebIdentity | null> {
    if (!row?.active || !row.password) return null;
    const native = row.legacyId ? await this.native.user(row.legacyId, true) : undefined;
    const user = directoryUser(row, native);
    if (!user.effectiveActive || !accessGroups.includes(user.group)) return null;
    const { hideCosts, hideBalances, ownCustomersOnly, classifier, parameter, company, supplierClassifiers, captureFrom, captureUntil } =
      effectiveUserSettings(native?.details, row.settings);
    return { id: user.id, name: user.name, identification: user.identification, group: user.group,
      legacyId: user.legacyId, administrator: user.administrator,
      access: { hideCosts, hideBalances, ownCustomersOnly, classifier, parameter, company, supplierClassifiers, captureFrom, captureUntil } };
  }

  private async permissions(client: PostgresClient, group: number, keys?: string[]) {
    const webPermissions = [
      { key: mexicoSalesCapturePermission, label: 'Capturar cotizaciones y pedidos web de México', module: 'Pedidos' },
      { key: mexicoPurchaseCapturePermissions.order, label: 'Capturar órdenes de compra web de México', module: 'O.C.' },
      { key: mexicoPurchaseCapturePermissions.reception, label: 'Registrar recepciones web de México', module: 'Recepciones' },
    ];
    const native = (await this.native.permissions(group, keys)).filter(permission => !webPermissions.some(web => web.key === permission.key));
    for (const permission of webPermissions) {
      if (!keys || keys.includes(permission.key)) native.push({ ...permission, allowed: false, requiresSupervisor: false });
    }
    const { rows } = await client.query<{ key: string; allowed: boolean }>(
      'SELECT permission_key AS key, allowed FROM tuvansa.web_permission_overrides WHERE group_id=$1', [group]);
    const overrides = new Map(rows.map(row => [row.key, row.allowed]));
    return native.map(({ allowed: inherited, ...permission }) => {
      const override = overrides.get(permission.key) ?? null;
      return { ...permission, inherited, override, allowed: (override ?? inherited) && !permission.requiresSupervisor };
    });
  }

  private async capabilities(client: PostgresClient, user: WebIdentity) {
    const permissions = await this.permissions(client, user.group, [
      ...requiredCatalog, ...Object.values(userActionPermissions), salesOrderPermission, companyPermission, movementCatalogPermission, ...Object.values(movementPermissions),
      ...Object.values(companyActionPermissions), ...catalogPermissionKeys, behaviorPermission, mexicoSalesCapturePermission,
      ...Object.values(mexicoPurchaseCapturePermissions),
    ]);
    const allowed = (key: string) => permissions.some(permission => permission.key === key && permission.allowed);
    const generalData = allowed(generalDataPermission);
    const movementTypes = generalData && allowed(movementCatalogPermission);
    const users = generalData && allowed(userCatalogPermission) && user.administrator;
    return { generalData, users,
      userActions: {
        create: users && allowed(userActionPermissions.create),
        edit: users && allowed(userActionPermissions.edit),
        remove: users && allowed(userActionPermissions.remove),
        activation: users && allowed(userActionPermissions.activation),
        fingerprints: users && allowed(userActionPermissions.fingerprints),
      },
      companyDetails: generalData && allowed(companyPermission), movementTypes,
      companyActions: companyActions(generalData, allowed),
      behaviors: generalData && allowed(behaviorPermission),
      catalogs: catalogCapabilities(generalData, allowed),
      movementActions: {
        next: movementTypes && allowed(movementPermissions.next),
        previous: movementTypes && allowed(movementPermissions.previous),
        search: movementTypes && allowed(movementPermissions.search),
        create: movementTypes && allowed(movementPermissions.create),
        edit: movementTypes && allowed(movementPermissions.edit),
        remove: this.qaMovementTypeRemoval && movementTypes && allowed(movementPermissions.edit),
      },
      captureMexicoSales: allowed(mexicoSalesCapturePermission),
      captureMexicoPurchaseOrders: allowed(mexicoPurchaseCapturePermissions.order),
      captureMexicoPurchaseReceptions: allowed(mexicoPurchaseCapturePermissions.reception),
      authorizeOrders: allowed(salesOrderPermission) };
  }

  async authenticate(token?: string) {
    if (!token) return null;
    return this.connection(async client => {
      const { rows } = await client.query<{ userId: string }>(`SELECT user_id AS "userId"
        FROM tuvansa.web_sessions
        WHERE digest=$1 AND idle_until>now() AND expires_at>now()`, [tokenDigest(token)]);
      if (!rows[0]) return null;
      const user = await this.identity(await this.getUser(client, rows[0].userId));
      if (!user) await this.revoke(client, rows[0].userId);
      return user;
    });
  }

  session(user: WebIdentity) {
    return this.connection(async client => ({ user, capabilities: await this.capabilities(client, user) }));
  }

  async requireCatalog(token?: string) {
    const user = await this.authenticate(token);
    if (!user) throw sessionRequired();
    if (!(await this.session(user)).capabilities.users) throw catalogDenied();
    return user;
  }

  async requireMexicoSalesCapture(user: WebIdentity) {
    const [permission] = await this.connection(client => this.permissions(client, user.group, [mexicoSalesCapturePermission]));
    if (!permission?.allowed) {
      throw new ApplicationError('Tu grupo no tiene permiso para capturar Ventas web de México.', 'ORDER_CAPTURE_FORBIDDEN', 403);
    }
  }

  async requireTruckSettlement(user: WebIdentity) {
    const [permission] = await this.connection(client => this.permissions(client, user.group, [truckSettlementPermission]));
    const { company } = user.access;
    if (!permission?.allowed || permission.requiresSupervisor || (company && company !== 1)) {
      throw new ApplicationError('Tu grupo no tiene permiso para la liquidación de camiones en México.', 'TRUCK_SETTLEMENT_FORBIDDEN', 403);
    }
  }

  async requireMexicoPurchaseCapture(user: WebIdentity, kind: MexicoPurchaseCapture) {
    const [permission] = await this.connection(client => this.permissions(client, user.group, [mexicoPurchaseCapturePermissions[kind]]));
    if (!permission?.allowed) {
      const action = kind === 'order' ? 'capturar órdenes de compra' : 'registrar recepciones';
      throw new ApplicationError(`Tu grupo no tiene permiso para ${action} web de México.`, 'PURCHASE_CAPTURE_FORBIDDEN', 403);
    }
  }

  async orderActor(token?: string) {
    const user = await this.authenticate(token);
    if (!user) throw sessionRequired();
    const [permission] = await this.connection(client => this.permissions(client, user.group, [salesOrderPermission]));
    if (permission?.requiresSupervisor) throw new ApplicationError('Esta acción requiere validación adicional de un supervisor en Omnis.', 'ORDER_SUPERVISOR_REQUIRED', 403);
    if (!permission?.allowed) throw new ApplicationError('El usuario no tiene permiso para autorizar pedidos.', 'ORDER_APPROVER_FORBIDDEN', 403);
    return { webUserId: user.id, ...(user.legacyId ? { userId: user.legacyId } : {}), userName: user.name, userIdentification: user.identification };
  }

  async policyLiabilityActor(token?: string) {
    const user = await this.authenticate(token);
    if (!user) throw sessionRequired();
    const [permission] = await this.connection(client => this.permissions(client, user.group, [duplicatePolicyLiabilityPermission]));
    if (!permission?.allowed || permission.requiresSupervisor || (user.access.company && user.access.company !== 1)) {
      throw new ApplicationError('Tu usuario no tiene permiso para duplicar pasivos en México.', 'POLICY_LIABILITY_FORBIDDEN', 403);
    }
    return { id: user.id, legacyId: user.legacyId ?? 0 };
  }

  async invoiceTransferActor(token?: string) {
    const user = await this.authenticate(token);
    if (!user) throw sessionRequired();
    const [permission] = await this.connection(client => this.permissions(client, user.group, [invoiceTransferPermission]));
    const { company, hideBalances, captureFrom, captureUntil } = user.access;
    if (!permission?.allowed || permission.requiresSupervisor || hideBalances || (company && company !== 1)) {
      throw new ApplicationError('Tu usuario no tiene permiso para traspasar remisiones en México.', 'INVOICE_TRANSFER_FORBIDDEN', 403);
    }
    return { id: user.id, legacyId: user.legacyId ?? 0, captureFrom, captureUntil };
  }

  async requireBankCheckPrint(token?: string) {
    const user = await this.authenticate(token);
    if (!user) throw sessionRequired();
    const [permission] = await this.connection(client => this.permissions(client, user.group, [bankCheckPrintPermission]));
    const { company, hideBalances } = user.access;
    if (!permission?.allowed || permission.requiresSupervisor || hideBalances || (company && company !== 1)) {
      throw new ApplicationError('Tu usuario no tiene permiso para imprimir cheques en México.', 'BANK_CHECK_PRINT_FORBIDDEN', 403);
    }
  }

  private async consumeAttempt(client: PostgresClient, key: string, limit: number) {
    const window = Math.floor(Date.now() / (15 * 60_000));
    const bucket = tokenDigest(`${window}:${key}`);
    const { rows } = await client.query<{ attempts: number }>(`INSERT INTO tuvansa.web_login_attempts(bucket,attempts,expires_at)
      VALUES($1,1,now()+interval '15 minutes')
      ON CONFLICT(bucket) DO UPDATE SET attempts=least(tuvansa.web_login_attempts.attempts+1,100)
      RETURNING attempts`, [bucket]);
    if (!rows[0] || rows[0].attempts > limit) throw new ApplicationError('Demasiados intentos. Vuelve a intentar más tarde.', 'WEB_LOGIN_LIMIT', 429);
  }

  async login(code: string, password: string, address: string, previousToken?: string) {
    const login = identification(code);
    const row = await this.connection(async client => {
      await client.query('DELETE FROM tuvansa.web_login_attempts WHERE expires_at<=now()');
      await this.consumeAttempt(client, `ip:${address}`, 60);
      await this.consumeAttempt(client, `user:${login}`, 10);
      return (await client.query<UserRow>(`SELECT ${userColumns} FROM tuvansa.web_users WHERE lower(identification)=$1`, [login])).rows[0];
    });
    if (!(await verifyPassword(password, row?.password)) || !row) throw invalidCredentials();
    const result = await this.transaction(async client => {
      const current = await this.getUser(client, row.id, true);
      const user = current?.password === row.password ? await this.identity(current) : null;
      if (!user) throw invalidCredentials();
      const session = { user, capabilities: await this.capabilities(client, user) };
      const token = newToken();
      if (previousToken) await client.query('DELETE FROM tuvansa.web_sessions WHERE digest=$1', [tokenDigest(previousToken)]);
      await client.query('DELETE FROM tuvansa.web_sessions WHERE idle_until<=now()');
      // Keep the existing idle deadline for older sessions. New sessions store one fixed deadline in both columns.
      await client.query(`INSERT INTO tuvansa.web_sessions(digest,user_id,idle_until,expires_at)
        SELECT $1,$2,deadline,deadline
        FROM (SELECT statement_timestamp() + $3::integer * interval '1 second' AS deadline) AS session_expiry`,
      [tokenDigest(token), user.id, webSessionLifetimeSeconds]);
      return { token, session };
    });
    return result;
  }

  async logout(token?: string) {
    if (token) await this.connection(client => client.query('DELETE FROM tuvansa.web_sessions WHERE digest=$1', [tokenDigest(token)]));
  }

  async activate(token: string, password: string) {
    const digest = tokenDigest(token);
    const found = await this.connection(client => client.query(
      'SELECT 1 FROM tuvansa.web_activations WHERE digest=$1 AND expires_at>now()', [digest]));
    if (!found.rows.length) throw this.invalidActivation();
    const hash = await hashPassword(password);
    await this.transaction(async client => {
      await this.lockAccess(client);
      const { rows } = await client.query<{ id: string }>(`DELETE FROM tuvansa.web_activations WHERE digest=$1
        AND expires_at>now() RETURNING user_id AS id`, [digest]);
      const row = rows[0] ? await this.getUser(client, rows[0].id, true) : undefined;
      if (!row || !(await this.identity({ ...row, password: hash }))) throw this.invalidActivation();
      await client.query('UPDATE tuvansa.web_users SET password_hash=$2,revision=revision+1 WHERE id=$1', [row.id, hash]);
      await this.revoke(client, row.id);
      await this.audit(client, row.id, 'activate', row.id, {});
    });
  }

  private invalidActivation() {
    return new ApplicationError('El enlace de activación venció o ya se utilizó.', 'WEB_ACTIVATION_INVALID', 400);
  }

  private async directory(client: PostgresClient) {
    const native = await this.native.users();
    const { rows } = await client.query<UserRow>(`SELECT ${userColumns} FROM tuvansa.web_users`);
    const saved = new Map(rows.map(row => [row.id, row]));
    return [
      ...native.map(user => directoryUser(saved.get(legacyKey(user.legacyId)), user)),
      ...rows.filter(user => user.legacyId === null).map(user => directoryUser(user)),
    ];
  }

  listUsers() {
    return this.connection(client => this.directory(client));
  }

  private async lockAccess(client: PostgresClient) {
    await client.query('SELECT pg_advisory_xact_lock(715009)');
  }

  private async catalogWrite<T>(id: string, action: UserAction | null,
    work: (client: PostgresClient, actions: Record<UserAction, boolean>) => Promise<T>) {
    return this.transaction(async client => {
      await this.lockAccess(client);
      const actor = await this.identity(await this.getUser(client, id));
      if (!actor) throw catalogDenied();
      const { users, userActions } = await this.capabilities(client, actor);
      if (!users) throw catalogDenied();
      if (action) ensureUserAction(userActions[action]);
      return work(client, userActions);
    });
  }

  private async audit(client: PostgresClient, actor: string, action: string, subject: string, details: object) {
    await client.query('INSERT INTO tuvansa.web_access_changes(actor,action,subject,details) VALUES($1,$2,$3,$4::jsonb)',
      [actor, action, subject, JSON.stringify(details)]);
  }

  private async revoke(client: PostgresClient, id: string) {
    await client.query('DELETE FROM tuvansa.web_sessions WHERE user_id=$1', [id]);
  }

  private async retainAdministrator(client: PostgresClient) {
    const administrators = (await this.directory(client)).filter(user => user.effectiveActive && user.administrator && user.configured);
    for (const group of new Set(administrators.map(user => user.group).filter(group => accessGroups.includes(group)))) {
      const permissions = await this.permissions(client, group, requiredCatalog);
      if (requiredCatalog.every(key => permissions.some(permission => permission.key === key && permission.allowed))) return;
    }
    throw new ApplicationError('Debe quedar un administrador activo con acceso a Usuarios.', 'WEB_LAST_ADMIN', 409);
  }

  private async saveProfile(client: PostgresClient, id: string, profile: UserProfile, previous?: DirectoryUser) {
    const login = identification(profile.identification);
    if (login.length > 32 || !webIdentificationPattern.test(login)) {
      throw new ApplicationError('Elige una identificación web válida para esta cuenta.', 'WEB_IDENTIFICATION_INVALID', 400);
    }
    const directory = await this.directory(client);
    if (directory.some(user => user.id !== id && [user.identification, user.legacyIdentification].some(code => code && identification(code) === login))) {
      throw new ApplicationError('La identificación ya está en uso. Elige una identificación web distinta.', 'WEB_IDENTIFICATION_IN_USE', 409);
    }
    const native = previous?.legacyId ? await this.native.user(previous.legacyId, true) : undefined;
    const { rows } = await client.query<UserRow>(`INSERT INTO tuvansa.web_users(id,legacy_id,identification,name,group_id,active,administrator,settings)
      VALUES($1,$2,$3,$4,$5,$6,$7,$8::jsonb)
      ON CONFLICT(id) DO UPDATE SET identification=excluded.identification,name=excluded.name,group_id=excluded.group_id,
        active=excluded.active,administrator=excluded.administrator,settings=tuvansa.web_users.settings || excluded.settings,
        revision=tuvansa.web_users.revision+1
      RETURNING ${userColumns}`, [id, previous?.legacyId ?? null, login, profile.name === native?.name ? null : profile.name,
      profile.group === native?.group ? null : profile.group, profile.active, profile.administrator, JSON.stringify(profile.settings ?? {})]);
    const settings = effectiveUserSettings(native?.details, rows[0]?.settings);
    if (profile.settings && settings.ownCustomersOnly && (!settings.classifier || !settings.parameter)) {
      throw new ApplicationError('Indica el clasificador y su parámetro para restringir los clientes.', 'WEB_USER_CLIENT_SCOPE_REQUIRED', 400);
    }
    if (profile.settings && settings.supplierClassifiers && !settings.classifier) {
      throw new ApplicationError('Indica el clasificador para los proveedores permitidos.', 'WEB_USER_SUPPLIER_SCOPE_REQUIRED', 400);
    }
    if (profile.settings && settings.captureFrom && settings.captureUntil && settings.captureFrom > settings.captureUntil) {
      throw new ApplicationError('La fecha inicial de capturas debe ser anterior o igual a la final.', 'WEB_USER_CAPTURE_RANGE_INVALID', 400);
    }
    return { ...directoryUser(rows[0], native), settings };
  }

  createUser(actor: string, profile: UserProfile) {
    return this.catalogWrite(actor, 'create', async client => {
      const user = await this.saveProfile(client, randomUUID(), profile);
      await this.audit(client, actor, 'create-user', user.id, user);
      return user;
    });
  }

  private async resolveUser(client: PostgresClient, id: string, lock: boolean) {
    const row = await this.getUser(client, id, lock);
    const legacyId = id.startsWith('g-') ? Number(id.slice(2)) : undefined;
    const native = legacyId ? await this.native.user(legacyId, true) : undefined;
    if ((legacyId && !native) || (!row && !native)) throw new ApplicationError('Usuario no encontrado.', 'WEB_USER_NOT_FOUND', 404);
    return { user: { ...directoryUser(row, native), settings: effectiveUserSettings(native?.details, row?.settings) },
      legacyDetails: native?.details ?? null };
  }

  getUserDetail(id: string): Promise<DirectoryUserDetail> {
    return this.connection(async client => {
      const { user, legacyDetails } = await this.resolveUser(client, id, false);
      const { rows } = await client.query<{ expiresAt: Date }>(
        'SELECT expires_at AS "expiresAt" FROM tuvansa.web_activations WHERE user_id=$1 AND expires_at>now()', [id]);
      return { ...user, legacyDetails, activationExpiresAt: rows[0] ? new Date(rows[0].expiresAt).toISOString() : null };
    });
  }

  private async selectedUser(client: PostgresClient, id: string, revision: number) {
    const { user } = await this.resolveUser(client, id, true);
    if (revision !== user.revision) throw stale();
    return user;
  }

  updateUser(actor: string, id: string, revision: number, profile: UserProfile) {
    return this.catalogWrite(actor, 'edit', async (client, actions) => {
      const previous = await this.selectedUser(client, id, revision);
      if (previous.active && !profile.active) ensureUserAction(actions.remove);
      return this.updateProfile(client, actor, previous, profile, 'update-user');
    });
  }

  removeUser(actor: string, id: string, revision: number) {
    return this.catalogWrite(actor, 'remove', async client => {
      const previous = await this.selectedUser(client, id, revision);
      if (!previous.active) return previous;
      const { identification, name, group, administrator } = previous;
      return this.updateProfile(client, actor, previous, { identification, name, group, administrator, active: false }, 'remove-user');
    });
  }

  private async updateProfile(
    client: PostgresClient, actor: string, previous: DirectoryUser, profile: UserProfile, action: 'update-user' | 'remove-user',
  ) {
    const user = await this.saveProfile(client, previous.id, profile, previous);
    if (!user.effectiveActive) {
      await this.revoke(client, user.id);
      await client.query('DELETE FROM tuvansa.web_activations WHERE user_id=$1', [user.id]);
    }
    await this.retainAdministrator(client);
    await this.audit(client, actor, action, user.id, { previous, user });
    return user;
  }

  private async issueActivation(client: PostgresClient, actor: string, user: DirectoryUser) {
    const token = newToken();
    await client.query(`INSERT INTO tuvansa.web_activations(digest,user_id,expires_at) VALUES($1,$2,now()+interval '24 hours')
      ON CONFLICT(user_id) DO UPDATE SET digest=excluded.digest,expires_at=excluded.expires_at`, [tokenDigest(token), user.id]);
    await client.query('UPDATE tuvansa.web_users SET password_hash=NULL,revision=revision+1 WHERE id=$1', [user.id]);
    await this.revoke(client, user.id);
    await this.audit(client, actor, 'issue-activation', user.id, {});
    return { token, revision: user.revision + 1 };
  }

  activateUser(actor: string, id: string, revision: number) {
    return this.catalogWrite(actor, 'activation', async client => {
      let user = await this.selectedUser(client, id, revision);
      if (!user.effectiveActive) throw new ApplicationError('Activa la ficha del usuario antes de emitir el enlace.', 'WEB_USER_INACTIVE', 409);
      if (!accessGroups.includes(user.group)) throw new ApplicationError('Asigna un grupo válido al usuario antes de emitir el enlace.', 'WEB_USER_GROUP_INVALID', 409);
      if (user.revision === 0) {
        const { identification, name, group, active, administrator } = user;
        user = await this.saveProfile(client, id, { identification, name, group, active, administrator }, user);
      }
      return this.issueActivation(client, actor, user);
    });
  }

  private async groupRevision(client: PostgresClient, group: number) {
    const { rows } = await client.query<GroupRow>('SELECT revision FROM tuvansa.web_permission_groups WHERE group_id=$1', [group]);
    return rows[0]?.revision ?? 0;
  }

  getGroup(group: number) {
    return this.connection(async client => ({ revision: await this.groupRevision(client, group), items: await this.permissions(client, group) }));
  }

  private async writeGroup(client: PostgresClient, group: number, changes: PermissionChange[]) {
    await client.query(`INSERT INTO tuvansa.web_permission_groups(group_id,revision) VALUES($1,1)
      ON CONFLICT(group_id) DO UPDATE SET revision=tuvansa.web_permission_groups.revision+1`, [group]);
    for (const { key, allowed } of changes) {
      if (allowed === null) {
        await client.query('DELETE FROM tuvansa.web_permission_overrides WHERE group_id=$1 AND permission_key=$2', [group, key]);
      } else {
        await client.query(`INSERT INTO tuvansa.web_permission_overrides(group_id,permission_key,allowed) VALUES($1,$2,$3)
          ON CONFLICT(group_id,permission_key) DO UPDATE SET allowed=excluded.allowed`, [group, key, allowed]);
      }
    }
  }

  updateGroup(actor: string, group: number, revision: number, changes: PermissionChange[]) {
    return this.catalogWrite(actor, null, async client => {
      if (revision !== await this.groupRevision(client, group)) throw stale();
      const previous = await this.permissions(client, group, changes.map(change => change.key));
      if (changes.some(change => !previous.some(item => item.key === change.key && !item.requiresSupervisor))) {
        throw new ApplicationError('El permiso no es editable en el catálogo web.', 'WEB_PERMISSION_INVALID', 400);
      }
      await this.writeGroup(client, group, changes);
      await this.retainAdministrator(client);
      await this.audit(client, actor, 'update-permissions', String(group), { previous, changes });
      return { revision: revision + 1, items: await this.permissions(client, group) };
    });
  }

  recoverAdministrator(id: string) {
    return this.transaction(async client => {
      await this.lockAccess(client);
      const row = await this.getUser(client, id, true);
      const native = row?.legacyId ? await this.native.user(row.legacyId) : undefined;
      const user = row ? directoryUser(row, native) : null;
      if (!user?.administrator || !user.effectiveActive) throw catalogDenied();
      return this.issueActivation(client, 'console-recovery', user);
    });
  }

  bootstrapAdministrator(legacyId: number, login?: string) {
    return this.transaction(async client => {
      await this.lockAccess(client);
      if ((await client.query('SELECT 1 FROM tuvansa.web_users WHERE administrator LIMIT 1')).rows.length) {
        throw new ApplicationError('Ya existe un administrador web. Usa el catálogo para administrar las cuentas.', 'WEB_ADMIN_EXISTS', 409);
      }
      const native = await this.native.user(legacyId);
      if (!native?.active || !accessGroups.includes(native.group)) {
        throw new ApplicationError('Elige un usuario activo de German para México con un grupo válido.', 'WEB_BOOTSTRAP_USER', 400);
      }
      const permissions = await this.permissions(client, native.group, requiredCatalog);
      if (permissions.length !== requiredCatalog.length || permissions.some(item => item.requiresSupervisor)) {
        throw new ApplicationError('Los permisos de acceso de German no están disponibles para ese grupo.', 'WEB_BOOTSTRAP_PERMISSION', 409);
      }
      const changes = permissions.filter(item => !item.allowed).map(item => ({ key: item.key, allowed: true }));
      if (changes.length) {
        await this.writeGroup(client, native.group, changes);
        await this.audit(client, 'bootstrap', 'update-permissions', String(native.group), { changes });
      }
      const user = directoryUser(undefined, native);
      const administrator = await this.saveProfile(client, user.id, { ...user, administrator: true, identification: login ?? user.identification }, user);
      await this.audit(client, 'bootstrap', 'create-administrator', administrator.id, administrator);
      return this.issueActivation(client, 'bootstrap', administrator);
    });
  }
}
