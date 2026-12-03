import type { ApiErrorBody } from '@corkboard/shared';

/** Thin fetch wrapper: same-origin cookies, JSON in/out, errors as AppError. */
export class ApiError extends Error {
  constructor(
    public readonly status: number,
    public readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

async function call<T>(method: string, url: string, payload?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    credentials: 'same-origin',
    headers: payload === undefined ? undefined : { 'content-type': 'application/json' },
    body: payload === undefined ? undefined : JSON.stringify(payload),
  });
  if (res.status === 204) return undefined as T;
  const isJson = res.headers.get('content-type')?.includes('application/json');
  const body = isJson ? await res.json() : await res.text();
  if (!res.ok) {
    const err = (isJson ? body : {}) as ApiErrorBody;
    throw new ApiError(res.status, err.error?.code ?? 'error', err.error?.message ?? `request failed (${res.status})`);
  }
  return body as T;
}

export const api = {
  get: <T>(url: string) => call<T>('GET', url),
  post: <T>(url: string, payload?: unknown) => call<T>('POST', url, payload),
  patch: <T>(url: string, payload?: unknown) => call<T>('PATCH', url, payload),
};

export function qs(params: Record<string, string | number | boolean | undefined>): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined && value !== '') search.set(key, String(value));
  }
  const s = search.toString();
  return s ? `?${s}` : '';
}
