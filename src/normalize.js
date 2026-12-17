// Normalization helpers. The dataset is messy on purpose: ids arrive in mixed
// case, names with stray whitespace, dates in two formats, datetimes in two
// timezones. Everything downstream compares normalized values only.

const ISO_DATE = /^(\d{4})-(\d{2})-(\d{2})$/;
const DMY_DATE = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/;
// A datetime must carry an explicit offset (Z or +HH:MM). Bare local times are
// rejected because the server's clock/timezone must never influence results.
const OFFSET_DATETIME =
  /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?(?:\.\d+)?(Z|[+-]\d{2}:\d{2})$/;

/** Trim + uppercase an identifier (student_id, session_id, caller_id, ...). */
export function normId(v) {
  return typeof v === 'string' ? v.trim().toUpperCase() : v;
}

/** Trim + collapse internal whitespace, keeping original casing for display. */
export function cleanName(v) {
  return String(v ?? '').trim().replace(/\s+/g, ' ');
}

/** Casefolded form used for matching only. */
export function normName(v) {
  return cleanName(v).toLowerCase();
}

function validIso(y, mo, d) {
  const iso = `${y}-${String(mo).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  const t = Date.parse(`${iso}T00:00:00Z`);
  if (Number.isNaN(t)) return null;
  const dt = new Date(t);
  if (dt.getUTCFullYear() !== Number(y) || dt.getUTCMonth() + 1 !== Number(mo) || dt.getUTCDate() !== Number(d)) return null;
  return iso;
}

/**
 * Parse a dataset date (YYYY-MM-DD or D/M/YYYY) to canonical YYYY-MM-DD.
 * Returns null when the value is not a real date.
 */
export function toIsoDate(v) {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  let m = ISO_DATE.exec(s);
  if (m) return validIso(m[1], m[2], m[3]);
  m = DMY_DATE.exec(s);
  if (m) return validIso(m[3], m[2], m[1]);
  return null;
}

/** Strict YYYY-MM-DD parser for tool arguments. Returns the string or null. */
export function parseIsoDateArg(v) {
  if (typeof v !== 'string') return null;
  const s = v.trim();
  if (!ISO_DATE.test(s)) return null;
  return validIso(...s.split('-'));
}

/**
 * Parse an ISO 8601 datetime that carries an offset to epoch ms.
 * Returns null when unparseable or when no offset is present.
 */
export function parseInstant(v) {
  if (typeof v !== 'string') return null;
  // Accept common valid ISO 8601 spellings: lowercase t/z and a compact offset.
  const s = v
    .trim()
    .replace(/^(\d{4}-\d{2}-\d{2})[tT]/, '$1T')
    .replace(/z$/i, 'Z')
    .replace(/([+-]\d{2})(\d{2})$/, '$1:$2');
  const m = OFFSET_DATETIME.exec(s);
  if (!m) return null;
  const [, year, month, day, hour, minute, second] = m;
  // Date.parse silently rolls over impossible dates (Feb 30 -> Mar 2), so
  // calendar fields are validated explicitly before handing off to it.
  if (validIso(year, month, day) === null) return null;
  if (Number(hour) > 23 || Number(minute) > 59 || Number(second ?? 0) > 59) return null;
  const ms = Date.parse(s);
  return Number.isNaN(ms) ? null : ms;
}

const dateFormatters = new Map();

function dateFormatter(timeZone) {
  let formatter = dateFormatters.get(timeZone);
  if (!formatter) {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    dateFormatters.set(timeZone, formatter);
  }
  return formatter;
}

/** Local calendar date (YYYY-MM-DD) of an epoch-ms instant in an IANA time zone. */
export function dateInTimeZone(ms, timeZone) {
  const parts = dateFormatter(timeZone).formatToParts(new Date(ms));
  const part = (type) => parts.find((p) => p.type === type)?.value;
  return `${part('year')}-${part('month')}-${part('day')}`;
}
