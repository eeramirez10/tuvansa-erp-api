export type CapturePeriod = { start: string | null; end: string | null };

export const dateInCapturePeriod = (date: string, period?: CapturePeriod) =>
  (!period?.start || date >= period.start) && (!period?.end || date <= period.end);

export function captureDate(date: string, period?: CapturePeriod) {
  if (period?.start && date < period.start) return period.start;
  if (period?.end && date > period.end) return period.end;
  return date;
}

