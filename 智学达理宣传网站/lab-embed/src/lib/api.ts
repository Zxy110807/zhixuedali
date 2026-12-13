export class ApiError extends Error {
  constructor(message: string, public status: number) {
    super(message);
  }
}

/** Anonymous device id. Lets a guest keep learning progress, then fold it into an account on sign-in. */
export function deviceId(): string {
  try {
    let id = localStorage.getItem('zx_device');
    if (!id || !/^[a-zA-Z0-9-]{16,64}$/.test(id)) {
      id = crypto.randomUUID();
      localStorage.setItem('zx_device', id);
    }
    return id;
  } catch {
    return 'session-' + Math.random().toString(36).slice(2).padEnd(16, '0');
  }
}

export async function api<T = unknown>(path: string, opts: { method?: string; body?: unknown } = {}): Promise<T> {
  const res = await fetch(`${import.meta.env.BASE_URL}api${path}`, {
    method: opts.method || (opts.body ? 'POST' : 'GET'),
    headers: { 'X-Device-Id': deviceId(), ...(opts.body ? { 'Content-Type': 'application/json' } : {}) },
    body: opts.body ? JSON.stringify(opts.body) : undefined,
    credentials: 'same-origin',
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError(data.error || `请求失败（${res.status}）`, res.status);
  return data as T;
}

/** POST that answers as a server-sent event stream. Calls onEvent for each event until the stream ends. */
export async function stream<E>(path: string, body: unknown, onEvent: (e: E) => void, signal?: AbortSignal): Promise<void> {
  const res = await fetch(`${import.meta.env.BASE_URL}api${path}`, {
    method: 'POST',
    headers: { 'X-Device-Id': deviceId(), 'Content-Type': 'application/json' },
    body: JSON.stringify(body ?? {}),
    credentials: 'same-origin',
    signal,
  });
  if (!res.ok || !res.body) {
    const data = await res.json().catch(() => ({}));
    throw new ApiError(data.error || `请求失败（${res.status}）`, res.status);
  }
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    let i: number;
    while ((i = buf.indexOf('\n\n')) >= 0) {
      const block = buf.slice(0, i);
      buf = buf.slice(i + 2);
      if (!block.startsWith('data:')) continue;
      try { onEvent(JSON.parse(block.slice(5)) as E); } catch { /* skip a malformed event */ }
    }
  }
}

/** Fire-and-forget analytics event. */
export function track(name: string, itemId?: string) {
  void fetch(`${import.meta.env.BASE_URL}api/events`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, itemId }),
    keepalive: true,
  }).catch(() => {});
}
