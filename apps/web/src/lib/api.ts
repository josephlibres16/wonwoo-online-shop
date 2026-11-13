import { healthResponseSchema, type HealthResponse } from '@wonwoo/shared';
import { supabase } from './supabase';

/** An error response from the API: `{ error: { code, message, details? } }`. */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
  }
}

/** Calls the API on the same origin, sending the Supabase session JWT when signed in. */
export async function apiFetch(path: string, init: RequestInit = {}): Promise<unknown> {
  const { data } = await supabase.auth.getSession();
  const headers = new Headers(init.headers);
  headers.set('Accept', 'application/json');
  if (init.body) headers.set('Content-Type', 'application/json');
  if (data.session) headers.set('Authorization', `Bearer ${data.session.access_token}`);

  const res = await fetch(`/api/v1${path}`, { ...init, headers });
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as {
      error?: { code?: string; message?: string; details?: unknown };
    } | null;
    throw new ApiError(
      res.status,
      body?.error?.code ?? 'http_error',
      body?.error?.message ?? `API ${res.status}`,
      body?.error?.details,
    );
  }
  if (res.status === 204) return null;
  return res.json();
}

/** JSON body helper: `apiSend('POST', '/cart/items', { … })`. */
export function apiSend(
  method: 'POST' | 'PUT' | 'PATCH' | 'DELETE',
  path: string,
  body?: unknown,
  headers?: Record<string, string>,
): Promise<unknown> {
  return apiFetch(path, {
    method,
    headers,
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

export async function getHealth(): Promise<HealthResponse> {
  return healthResponseSchema.parse(await apiFetch('/health'));
}
