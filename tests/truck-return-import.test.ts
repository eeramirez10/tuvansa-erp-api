import { describe, expect, it, vi } from 'vitest';
import { importTruckReturns } from '../src/modules/sales/invoicing/application/use-cases/import-truck-returns.js';

describe('Lee archivo en Liquidación camión', () => {
  it('muestra las devoluciones A, B y C observadas en OMNIS', async () => {
    const contents = 'A\r\n01102768,1\r\nB\r\n01102530,1\r\nC\r\n01102924,1\r\n';
    const catalog = vi.fn(async (ids: string[]) => new Map(ids.map((id) => [id, id])));
    await expect(importTruckReturns(contents, catalog)).resolves.toEqual([
      { code: '01102768', type: 'A', quantity: 1, previousReturns: 0 },
      { code: '01102530', type: 'B', quantity: 1, previousReturns: 0 },
      { code: '01102924', type: 'C', quantity: 1, previousReturns: 0 },
    ]);
    expect(catalog).toHaveBeenCalledWith(['01102768', '01102530', '01102924']);
  });

  it('agrupa el código y sus alias conservando el tipo y la cantidad nativa', async () => {
    const contents = '\uFEFFB\r\n001234\r\nA\r\nEAN123,2\r\nSKU123\r\n001234,0\r\nB\r\nNO-REGISTRADO\r\n';
    const catalog = async () => new Map([['EAN123', '001234'], ['SKU123', '001234']]);
    await expect(importTruckReturns(contents, catalog)).resolves.toEqual([
      { code: '001234', type: 'A', quantity: 5, previousReturns: 0 },
      { code: '001234', type: 'B', quantity: 1, previousReturns: 0 },
      { code: 'NO-REGISTRADO', type: 'B', quantity: 1, previousReturns: 0 },
    ]);
  });

  it('conserva vacía la lista cuando todos los campos llegan en un renglón de tabuladores', async () => {
    await expect(importTruckReturns('A\t01102768,1\tB\t01102530,1', async () => new Map())).resolves.toEqual([]);
  });

  it('informa la línea de cantidad no válida antes de consultar el catálogo', async () => {
    const catalog = vi.fn(async () => new Map());
    await expect(importTruckReturns('A\r\n001234,1.5', catalog)).rejects.toMatchObject({
      code: 'TRUCK_RETURN_FILE_INVALID', message: expect.stringContaining('2'),
    });
    expect(catalog).not.toHaveBeenCalled();
  });
});
