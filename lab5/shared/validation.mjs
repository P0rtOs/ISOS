export class HttpError extends Error {
  constructor(status, message) { super(message); this.status = status; }
}

export function requireValue(condition, message) {
  if (!condition) throw new HttpError(400, message);
}

export function object(value) {
  requireValue(value !== null && typeof value === 'object' && !Array.isArray(value), 'Expected a JSON object');
  return value;
}

export function fields(value, allowed) {
  object(value);
  requireValue(Object.keys(value).every(key => allowed.includes(key)), 'Unknown input field');
}

export function text(value, name, max = 200) {
  requireValue(typeof value === 'string' && value.trim().length > 0 && value.trim().length <= max, `${name} must be a non-empty string (max ${max})`);
  return value.trim();
}

export function uuid(value, name = 'id') {
  requireValue(typeof value === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(value), `${name} must be a UUID`);
  return value.toLowerCase();
}

export function month(value) {
  requireValue(typeof value === 'string' && /^(?!0000)\d{4}-(0[1-9]|1[0-2])$/.test(value), 'month must be YYYY-MM');
  return value;
}

export function date(value) {
  requireValue(typeof value === 'string' && /^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value), 'date must be YYYY-MM-DD');
  const parsed = new Date(`${value}T00:00:00.000Z`);
  requireValue(!Number.isNaN(parsed.valueOf()) && parsed.toISOString().slice(0, 10) === value, 'Invalid calendar date');
  return value;
}

// Validate decimal strings; calculations are performed by PostgreSQL NUMERIC.
export function money(value, name = 'amount') {
  requireValue(typeof value === 'string' && /^(0|[1-9]\d{0,9})(\.\d{1,2})?$/.test(value), `${name} must be a decimal string with at most 10 integer and 2 fractional digits`);
  const [whole, fraction = ''] = value.split('.');
  requireValue(BigInt(whole) * 100n + BigInt(fraction.padEnd(2, '0')) > 0n, `${name} must be greater than zero`);
  return `${whole}.${fraction.padEnd(2, '0')}`;
}

export function currency(value) {
  requireValue(value === undefined || value === 'UAH', 'Only UAH is supported');
  return 'UAH';
}

export function transactionEvent(event) {
  object(event);
  uuid(event.eventId, 'eventId');
  requireValue(['TransactionCreated', 'TransactionUpdated', 'TransactionDeleted', 'TransactionCompensated'].includes(event.eventType), 'Unknown transaction event');
  const data = object(event.data);
  uuid(data.transactionId, 'transactionId');
  uuid(data.userId, 'userId');
  requireValue(Number.isSafeInteger(data.version) && data.version > 0, 'Invalid version');
  requireValue(['expense', 'income'].includes(data.type), 'Invalid transaction type');
  money(data.amount);
  currency(data.currency);
  date(data.date);
  if (data.sagaId !== undefined) uuid(data.sagaId, 'sagaId');
  if (event.eventType === 'TransactionCompensated') uuid(data.sagaId, 'sagaId');
  return data;
}
