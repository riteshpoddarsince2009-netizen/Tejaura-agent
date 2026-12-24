function parseField(field: string, min: number, max: number): Set<number> | null {
  const values = new Set<number>();
  for (const part of field.split(',')) {
    const trimmed = part.trim();
    if (!trimmed) return null;
    if (trimmed === '*') {
      for (let value = min; value <= max; value += 1) values.add(value);
      continue;
    }
    const stepMatch = trimmed.match(/^\*\/(\d+)$/);
    if (stepMatch) {
      const step = Number(stepMatch[1]);
      if (!Number.isInteger(step) || step <= 0) return null;
      for (let value = min; value <= max; value += step) values.add(value);
      continue;
    }
    const rangeMatch = trimmed.match(/^(\d+)-(\d+)(?:\/(\d+))?$/);
    if (rangeMatch) {
      const start = Number(rangeMatch[1]);
      const end = Number(rangeMatch[2]);
      const step = Number(rangeMatch[3] ?? '1');
      if (start < min || end > max || start > end || step <= 0) return null;
      for (let value = start; value <= end; value += step) values.add(value);
      continue;
    }
    if (!/^\d+$/.test(trimmed)) return null;
    const value = Number(trimmed);
    if (value < min || value > max) return null;
    values.add(value);
  }
  return values;
}

export function isValidCron(expression: string): boolean {
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5) return false;
  return (
    parseField(fields[0]!, 0, 59) !== null &&
    parseField(fields[1]!, 0, 23) !== null &&
    parseField(fields[2]!, 1, 31) !== null &&
    parseField(fields[3]!, 1, 12) !== null &&
    parseField(fields[4]!, 0, 6) !== null
  );
}

export function cronMatches(expression: string, date: Date): boolean {
  const fields = expression.trim().split(/\s+/);
  if (fields.length !== 5) return false;
  const minute = parseField(fields[0]!, 0, 59);
  const hour = parseField(fields[1]!, 0, 23);
  const dom = parseField(fields[2]!, 1, 31);
  const month = parseField(fields[3]!, 1, 12);
  const dow = parseField(fields[4]!, 0, 6);
  if (!minute || !hour || !dom || !month || !dow) return false;
  if (!minute.has(date.getUTCMinutes())) return false;
  if (!hour.has(date.getUTCHours())) return false;
  if (!month.has(date.getUTCMonth() + 1)) return false;
  const dayMatches = dom.has(date.getUTCDate());
  const weekdayMatches = dow.has(date.getUTCDay());
  if (fields[2] !== '*' && fields[4] !== '*') {
    return dayMatches || weekdayMatches;
  }
  return dayMatches && weekdayMatches;
}

export function minuteSlot(date: Date): string {
  return date.toISOString().slice(0, 16);
}
