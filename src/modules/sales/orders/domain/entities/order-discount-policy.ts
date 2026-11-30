import { ConflictError } from '../../../../../shared/domain/errors/conflict-error.js';
import type { OrderLine } from './order.js';
import type { OrderLineWriteValues } from '../repositories/orders-repository.js';

export function rejectLineDiscount(): never {
  throw new ConflictError('El comportamiento 5 bloquea los descuentos por partida.', 'ORDER_LINE_DISCOUNT_FORBIDDEN');
}

export function sameOrderLine(line: OrderLineWriteValues, existing: OrderLine) {
  return (line.lineId === undefined || line.lineId === existing.id) &&
    line.productId === existing.productId && line.quantity === existing.ordered &&
    line.price === existing.price && (line.discount ?? 0) === existing.discount;
}

export function validateEditedLineDiscounts(lines: OrderLineWriteValues[], existing: OrderLine[]) {
  const unused = new Set(existing);
  // Resolve explicitly identified rows first. A saved discount can be retained once.
  const written = [...lines.filter(line => line.lineId !== undefined), ...lines.filter(line => line.lineId === undefined)];
  for (const line of written) {
    const match = [...unused].find(original => sameOrderLine(line, original));
    if (match) unused.delete(match);
    else if (line.discount) rejectLineDiscount();
  }
}
