import { Prisma } from '../generated/prisma/client.js';
import { ValidationError } from './errors.js';

interface CursorPayload {
  id: string;
  createdAt?: string;
}

const UUID_REGEX = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function decodeCursorPayload(cursor: string): CursorPayload {
  try {
    const decoded = Buffer.from(cursor, 'base64').toString('utf-8');
    const parsed = JSON.parse(decoded);
    if (typeof parsed === 'object' && parsed !== null && typeof parsed.id === 'string' && UUID_REGEX.test(parsed.id)) {
      return parsed as CursorPayload;
    }
  } catch {}
  throw new ValidationError('Invalid cursor');
}

export function encodeCursor(payload: string | { id: string; createdAt?: string | Date }): string {
  if (typeof payload === 'string') {
    return Buffer.from(payload).toString('base64');
  }
  const createdAt = payload.createdAt instanceof Date
    ? payload.createdAt.toISOString()
    : payload.createdAt;
  return Buffer.from(JSON.stringify({ id: payload.id, createdAt })).toString('base64');
}

export function parseCursor(cursor?: string) {
  if (!cursor) return { cursorId: null as string | null, cursorDate: null as Date | null };
  const payload = decodeCursorPayload(cursor);
  let cursorDate: Date | null = null;
  if (payload.createdAt) {
    const d = new Date(payload.createdAt);
    if (!Number.isNaN(d.getTime())) cursorDate = d;
  }
  return { cursorId: payload.id, cursorDate };
}

export function paginate<T extends { id: string; createdAt: Date }>(
  results: T[],
  limit: number,
) {
  const hasMore = results.length > limit;
  const data = hasMore ? results.slice(0, limit) : results;
  const cursor = data.length > 0
    ? encodeCursor({ id: data[data.length - 1].id, createdAt: data[data.length - 1].createdAt })
    : null;
  return { data, pagination: { cursor, hasMore } };
}

/**
 * Returns a Prisma.Sql fragment for cursor-based pagination in raw SQL queries.
 * Produces `TRUE` when no cursor is provided, otherwise a keyset condition
 * comparing (dateColumn, id) to the cursor values.
 */
export function buildCursorFilter(
  cursor: string | undefined,
  tableAlias: string,
  dateColumn = 'created_at',
): Prisma.Sql {
  const { cursorId, cursorDate } = parseCursor(cursor);
  if (!cursorId) return Prisma.sql`TRUE`;

  const dateCol = Prisma.raw(`${tableAlias}.${dateColumn}`);
  const idCol = Prisma.raw(`${tableAlias}.id`);

  if (cursorDate) {
    return Prisma.sql`(${dateCol}, ${idCol}) < (${cursorDate}::timestamptz, ${cursorId}::uuid)`;
  }
  return Prisma.sql`${idCol} < ${cursorId}::uuid`;
}

/**
 * Mutates a Prisma ORM `where` clause to add cursor-based pagination conditions.
 * Used by findMany-style queries (as opposed to raw SQL).
 */
export function applyCursorToWhere(cursor: string | undefined, where: Record<string, any>): void {
  const { cursorId, cursorDate } = parseCursor(cursor);
  if (!cursorId) return;

  if (cursorDate) {
    where.OR = [
      { createdAt: { lt: cursorDate } },
      { createdAt: cursorDate, id: { lt: cursorId } },
    ];
  } else {
    where.id = { lt: cursorId };
  }
}
