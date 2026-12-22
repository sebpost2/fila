import type { Outcome, TicketView } from '../../src/queue/types.js';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

const STAFF_KEY = 'fila.staffKey';

async function call<T>(
  method: 'GET' | 'POST',
  path: string,
  body?: unknown,
): Promise<T> {
  const key = sessionStorage.getItem(STAFF_KEY);
  const res = await fetch(`/api${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      ...(key ? { 'x-staff-key': key } : {}),
    },
    ...(method === 'POST' ? { body: JSON.stringify(body ?? {}) } : {}),
  });
  if (res.status === 401) {
    // ponytail: a browser prompt is the whole login. Build a real one if staff ever sign in here.
    const given = window.prompt('Clave de ventanilla');
    if (!given) throw new ApiError(401, 'Hace falta la clave de ventanilla.');
    sessionStorage.setItem(STAFF_KEY, given);
    return call(method, path, body);
  }
  if (!res.ok) {
    const data = (await res.json().catch(() => null)) as {
      message?: unknown;
    } | null;
    throw new ApiError(
      res.status,
      typeof data?.message === 'string'
        ? data.message
        : 'Algo salió mal. Intenta de nuevo.',
    );
  }
  return (await res.json()) as T;
}

export const api = {
  take: (serviceId: number) =>
    call<TicketView>('POST', '/tickets', { serviceId }),
  ticket: (id: string) => call<TicketView>('GET', `/tickets/${id}`),
  next: (counterId: number) =>
    call<{ ticket: TicketView | null }>('POST', `/counters/${counterId}/next`),
  finish: (counterId: number, outcome: Outcome) =>
    call<TicketView>('POST', `/counters/${counterId}/finish`, { outcome }),
};
