export interface ProxyHealth {
  ok: boolean;
  tokenRequired?: boolean;
}

/** Comprueba que el proxy local responde. Nunca lanza. */
export async function checkProxyHealth(timeoutMs = 3000): Promise<ProxyHealth> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetch('/proxy/health', {
      signal: controller.signal,
      headers: { Accept: 'application/json' },
      cache: 'no-store',
    });
    if (!response.ok) return { ok: false };
    const data = (await response.json()) as { ok?: unknown; tokenRequired?: unknown };
    return { ok: data.ok === true, tokenRequired: data.tokenRequired === true };
  } catch {
    return { ok: false };
  } finally {
    clearTimeout(timer);
  }
}
