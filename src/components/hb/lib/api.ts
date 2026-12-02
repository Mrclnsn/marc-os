/**
 * Thin fetch wrapper for the backend. Same origin, so the session cookie goes along and the
 * browser sets the Origin header the backend checks on every change.
 */

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public issues?: { path: string; message: string }[],
  ) {
    super(message);
  }
}

/** Fired on any 401, so the app can show the login screen again. */
export const UNAUTHORIZED_EVENT = 'hb:unauthorized';

export async function api<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(path, {
    method: init.method ?? 'GET',
    headers: init.body !== undefined ? { 'Content-Type': 'application/json' } : undefined,
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    credentials: 'same-origin',
    cache: 'no-store',
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const d = (data ?? {}) as { error?: string; issues?: { path: string; message: string }[] };
    if (res.status === 401 && path !== '/api/hb/auth/login') window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
    throw new ApiError(res.status, d.error ?? `Fout ${res.status}`, d.issues);
  }
  return data as T;
}

export const get = <T>(path: string) => api<T>(path);
export const post = <T>(path: string, body: unknown = {}) => api<T>(path, { method: 'POST', body });
export const put = <T>(path: string, body: unknown) => api<T>(path, { method: 'PUT', body });
export const del = <T>(path: string) => api<T>(path, { method: 'DELETE' });

export function errorText(err: unknown): string {
  if (err instanceof ApiError) {
    if (err.issues?.length) return `${err.message} ${err.issues.map((i) => `${i.path}: ${i.message}`).join('; ')}`;
    return err.message;
  }
  if (err instanceof TypeError) return 'De backend is niet bereikbaar.';
  return String(err);
}

/** Upload of a file as the raw body (application/octet-stream), with metadata in the query string. */
export async function uploadFile<T>(path: string, file: Blob, query: Record<string, string>): Promise<T> {
  const qs = new URLSearchParams(query).toString();
  const res = await fetch(`${path}?${qs}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/octet-stream' },
    body: file,
    credentials: 'same-origin',
    cache: 'no-store',
  });
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    data = null;
  }
  if (!res.ok) {
    const d = (data ?? {}) as { error?: string };
    if (res.status === 401) window.dispatchEvent(new Event(UNAUTHORIZED_EVENT));
    throw new ApiError(res.status, d.error ?? `Fout ${res.status}`);
  }
  return data as T;
}
