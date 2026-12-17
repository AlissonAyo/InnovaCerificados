// Cliente HTTP: misma procedencia, cookie de sesión HttpOnly y token CSRF en memoria (nunca en localStorage).
let csrfToken = '';

export function setCsrfToken(token: string) {
  csrfToken = token;
}

export class ApiError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

async function parse(res: Response) {
  const text = await res.text();
  const body = text ? JSON.parse(text) : null;
  if (!res.ok) {
    const raw = body?.message;
    const message = Array.isArray(raw) ? raw.join('. ') : raw || errorByStatus(res.status);
    throw new ApiError(res.status, message);
  }
  return body;
}

function errorByStatus(status: number) {
  if (status === 429) return 'Demasiados intentos. Espere un momento e intente de nuevo.';
  if (status === 403) return 'No tiene permisos para esta operación.';
  if (status === 401) return 'Su sesión no es válida o expiró.';
  return 'Ocurrió un error inesperado. Intente nuevamente.';
}

export async function apiGet<T>(path: string): Promise<T> {
  return parse(await fetch(`/api${path}`, { credentials: 'same-origin', cache: 'no-store' }));
}

export async function apiSend<T>(method: 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (csrfToken) headers['X-CSRF-Token'] = csrfToken;
  return parse(
    await fetch(`/api${path}`, {
      method,
      credentials: 'same-origin',
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    }),
  );
}

/** Envío multipart (carga de archivos) con token CSRF. */
export async function apiUpload<T>(path: string, form: FormData): Promise<T> {
  const headers: Record<string, string> = {};
  if (csrfToken) headers['X-CSRF-Token'] = csrfToken;
  return parse(await fetch(`/api${path}`, { method: 'POST', credentials: 'same-origin', headers, body: form }));
}

/** Descarga binaria interna (p. ej. imagen de una página del visor). No guarda nada en caché. */
export async function apiBlob(path: string): Promise<Blob> {
  const res = await fetch(`/api${path}`, { credentials: 'same-origin', cache: 'no-store' });
  if (!res.ok) {
    const body = await res.json().catch(() => null);
    throw new ApiError(res.status, body?.message ?? errorByStatus(res.status));
  }
  return res.blob();
}

/** POST que sobrevive al cierre de la página (cierre de vistas del visor). */
export function apiBeacon(path: string) {
  const headers: Record<string, string> = {};
  if (csrfToken) headers['X-CSRF-Token'] = csrfToken;
  void fetch(`/api${path}`, { method: 'POST', credentials: 'same-origin', headers, keepalive: true }).catch(() => undefined);
}
