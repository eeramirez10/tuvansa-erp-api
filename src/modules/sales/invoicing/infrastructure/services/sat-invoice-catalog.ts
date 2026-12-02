import catalog from './sat-invoice-catalog.json' with { type: 'json' };

type DateGroup = { start: string; end: string };
type NumericRange = number | number[];

function active({ start, end }: DateGroup, date: string) {
  return (!start || start <= date) && (!end || date <= end);
}

function numericCode(groups: (string | NumericRange[])[][], value: string, date: string) {
  const key = Number(value);
  return groups.some(([start, end, ranges]) => typeof start === 'string' && typeof end === 'string' &&
    Array.isArray(ranges) && active({ start, end }, date) &&
    ranges.some(range => typeof range === 'number' ? range === key : key >= range[0]! && key <= range[1]!));
}

export function validPostalCode(value: string, date: string) {
  return /^\d{5}$/.test(value) && numericCode(catalog.postal, value, date);
}

export function validProductCode(value: string, date: string) {
  return /^\d{8}$/.test(value) && numericCode(catalog.products, value, date);
}

export function validUnitCode(value: string, date: string) {
  return catalog.units.some(([start, end, codes]) => typeof start === 'string' && typeof end === 'string' &&
    Array.isArray(codes) && active({ start, end }, date) && codes.includes(value));
}

export function validReceiverRfc(value: string) {
  const match = /^[A-ZÑ&]{3,4}(\d{2})(\d{2})(\d{2})[A-Z0-9]{3}$/.exec(value);
  if (!match || value === 'XAXX010101000' || value === 'XEXX010101000') return false;
  const day = `20${match[1]}-${match[2]}-${match[3]}`;
  const parsed = new Date(`${day}T00:00:00Z`);
  return !Number.isNaN(parsed.valueOf()) && parsed.toISOString().startsWith(day);
}

export function compatibleCfdiUses(rfc: string, regime: string, date: string) {
  const personType = rfc.length === 12 ? 'legal' : 'natural';
  const allowedRegime = catalog.regimes.some(entry =>
    entry.code === regime && entry[personType] && active(entry, date));
  if (!allowedRegime) return null;
  return catalog.uses.filter(entry => entry[personType] && active(entry, date) &&
    entry.regimes.includes(regime) && entry.code !== 'CP01' && entry.code !== 'CN01')
    .map(({ code, label }) => ({ code, label }));
}
