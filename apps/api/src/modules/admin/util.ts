import type { Request } from 'express';
import { z } from 'zod';
import { userClient } from '../../db/userClient.js';
import { HttpError } from '../../middleware/errorHandler.js';

// Small helpers shared by the admin routers.

/** The `:id` route parameter as a uuid, or the router's own 404 (a malformed id is "not found"). */
export function uuidParam(req: Request, notFound: () => HttpError, name = 'id'): string {
  const id = z.uuid().safeParse(req.params[name]);
  if (!id.success) throw notFound();
  return id.data;
}

/**
 * The search box as a PostgREST `or` filter over the given columns (`ilike`). Only letters, digits,
 * space and `@ . _ -` survive, so the input cannot change the filter's syntax. Null when empty.
 */
export function likeFilter(q: string, columns: string[]): string | null {
  const text = q
    .replace(/[^\p{L}\p{N}@._ -]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!text) return null;
  const like = `"*${text}*"`;
  return columns.map((c) => `${c}.ilike.${like}`).join(',');
}

/** Names for a set of profile ids (actors, authors, customers). `audit` rows have no FK to embed. */
export async function profileNames(
  req: Request,
  ids: (string | null | undefined)[],
): Promise<Map<string, string | null>> {
  const unique = [...new Set(ids.filter((v): v is string => !!v))];
  const names = new Map<string, string | null>();
  if (unique.length === 0) return names;
  const { data, error } = await userClient(req)
    .from('profiles')
    .select('id, full_name, email')
    .in('id', unique);
  if (error) throw error;
  for (const p of data ?? [])
    names.set(p.id as string, (p.full_name as string | null) ?? (p.email as string | null));
  return names;
}

/** A unique-violation (23505) from a plain write, as the router's own 409. */
export function conflictIf23505(error: { code?: string } | null, code: string, message: string) {
  if (error?.code === '23505') throw new HttpError(409, code, message);
}
