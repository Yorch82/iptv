const PROXY_TOKEN_KEY = 'butaca:proxyToken';

/** Token opcional para el proxy local cuando se arranca con PROXY_TOKEN (p. ej. expuesto en LAN). */
export function getProxyToken(): string {
  try {
    return window.localStorage.getItem(PROXY_TOKEN_KEY) ?? '';
  } catch {
    return '';
  }
}

export function setProxyToken(token: string): void {
  try {
    const clean = token.trim();
    if (clean) window.localStorage.setItem(PROXY_TOKEN_KEY, clean);
    else window.localStorage.removeItem(PROXY_TOKEN_KEY);
  } catch {
    // Sin persistencia: el token solo se usaría en esta sesión si se pasara por otro medio.
  }
}
