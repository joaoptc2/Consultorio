import { type SQL, sql } from 'drizzle-orm';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
import { z } from 'zod';
import { Errors } from '../../core/http/errors.js';

/** Keyset cursor: exact (microsecond) timestamp + id of the last row of a page. */
export interface Cursor {
  ts: string;
  id: string;
}

const CURSOR_TS_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{6}Z$/;

/** Timestamp column rendered as UTC text with microseconds (JS Dates only keep milliseconds). */
export function microsText(column: AnyPgColumn): SQL<string> {
  return sql<string>`to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
}

export function encodeCursor(c: Cursor): string {
  return Buffer.from(`${c.ts}|${c.id}`).toString('base64url');
}

/** Decodes an opaque cursor; 400 VALIDATION_ERROR when malformed. Undefined input → null. */
export function decodeCursor(raw: string | undefined): Cursor | null {
  if (!raw) return null;
  let decoded = '';
  try {
    decoded = Buffer.from(raw, 'base64url').toString('utf8');
  } catch {
    decoded = '';
  }
  const [ts, id] = decoded.split('|');
  if (!ts || !CURSOR_TS_RE.test(ts) || !id || !z.uuid().safeParse(id).success) {
    throw Errors.validation('Cursor inválido.', [{ path: 'query.cursor', message: 'Cursor inválido' }]);
  }
  return { ts, id };
}

/** `(ts, id) < (cursor.ts, cursor.id)` — rows strictly older than the cursor. */
export function olderThan(tsColumn: AnyPgColumn, idColumn: AnyPgColumn, cursor: Cursor): SQL {
  return sql`(${tsColumn}, ${idColumn}) < (${cursor.ts}::timestamptz, ${cursor.id}::uuid)`;
}
