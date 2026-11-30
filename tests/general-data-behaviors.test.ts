import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { createBehaviorsRouter } from '../src/modules/general-data/behaviors/presentation/behaviors-router.js';
import { newToken } from '../src/modules/general-data/users/infrastructure/web-credentials.js';
import { cookieName } from '../src/modules/general-data/users/presentation/web-session-http.js';
import { errorHandler } from '../src/shared/infrastructure/http/error-handler.js';

const token = newToken();
const base = '/api/general-data/behaviors';

function fixture(flags: string | null | undefined, capabilities = { generalData: true, behaviors: true }) {
  const readFlags = vi.fn(async () => flags);
  const actor = { id: 'behavior-test', identification: 'qa', name: 'Prueba', group: 0, legacyId: null, administrator: false };
  const app = express().use(base, createBehaviorsRouter({
    authenticate: async candidate => candidate === token ? actor : null,
    session: async () => ({ capabilities }),
  }, readFlags)).use(errorHandler);
  const get = (suffix = '') => request(app).get(base + suffix).set('Cookie', `${cookieName}=${token}`);
  return { app, get, readFlags };
}

describe('Comportamientos en consulta', () => {
  it('rechaza sesiones sin los permisos y evita consultar los valores', async () => {
    const { app, get, readFlags } = fixture('1', { generalData: true, behaviors: false });
    await request(app).get(base).expect(401);
    await get().expect(403);
    expect(readFlags).not.toHaveBeenCalled();

    const noGeneralData = fixture('1', { generalData: false, behaviors: true });
    await noGeneralData.get().expect(403);
    expect(noGeneralData.readFlags).not.toHaveBeenCalled();
  });

  it('devuelve las posiciones confirmadas en orden y conserva valores sin interpretación', async () => {
    const { get } = fixture('0'.repeat(9) + '1?');
    const response = await get().expect(200);
    expect(response.headers['cache-control']).toBe('no-store');
    const { items, pendingModules } = response.body.data;
    expect(items).toEqual(expect.arrayContaining([
      { position: 2, label: 'Facturar pedidos sólo con inventarios.', modules: ['FACT'], enabled: false },
      { position: 10, label: 'Facturar pedidos únicamente asignados.', modules: ['FACT'], enabled: true },
      expect.objectContaining({ position: 11, enabled: null }),
      expect.objectContaining({ position: 121, enabled: null }),
    ]));
    const positions = items.map((item: { position: number }) => item.position);
    expect(positions).toEqual([...new Set(positions)].sort((a, b) => a - b));
    expect(pendingModules).toHaveLength(11);
    expect(pendingModules).toContain('CON');
  });

  it('valida filtros e incluye una opción compartida en sus dos módulos', async () => {
    const { get, readFlags } = fixture(null);
    await get('?module=UNKNOWN').expect(400);
    await get('?module=PED&module=FACT').expect(400);
    expect(readFlags).not.toHaveBeenCalled();
    for (const module of ['PED', 'FACT']) {
      const { body } = await get('?module=' + module).expect(200);
      const { items } = body.data;
      expect(items).toContainEqual(expect.objectContaining({ position: 5, enabled: null }));
      expect(items.every((item: { modules: string[] }) => item.modules.includes(module))).toBe(true);
    }
  });

  it('distingue una empresa ausente y ofrece solamente consulta', async () => {
    const { app, get, readFlags } = fixture(undefined);
    await request(app).patch(base).set('Cookie', `${cookieName}=${token}`).expect(404);
    expect(readFlags).not.toHaveBeenCalled();
    await get().expect(404).expect(({ body }) => expect(body.error.code).toBe('COMPANY_NOT_FOUND'));
  });
});
