const DEVELOPMENT_API_BASE_URL = 'http://localhost:5000'

export function resolveApiBaseUrl(configuredUrl: string | undefined, isDevelopment: boolean): string {
  const value = configuredUrl?.trim().replace(/\/+$/, '')
  if (!value) {
    if (isDevelopment) return DEVELOPMENT_API_BASE_URL
    throw new Error('VITE_API_URL must be configured for production builds.')
  }

  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw new Error('VITE_API_URL must be a valid HTTP(S) origin.')
  }

  if ((url.protocol !== 'https:' && url.protocol !== 'http:') || url.username || url.password || url.pathname !== '/' || url.search || url.hash) {
    throw new Error('VITE_API_URL must be an HTTP(S) origin without credentials, path, query, or fragment.')
  }

  return url.origin
}

export function buildApiUrl(baseUrl: string, path: string): string {
  if (!path.startsWith('/')) throw new Error('API paths must start with a slash.')
  return new URL(path, `${baseUrl.replace(/\/+$/, '')}/`).toString()
}

export function buildMatchWebSocketUrl(baseUrl: string, matchId: string, since: number): string {
  const url = new URL('/ws', baseUrl)
  if (url.protocol === 'https:') url.protocol = 'wss:'
  else if (url.protocol === 'http:') url.protocol = 'ws:'
  else throw new Error('The API base URL must use HTTP or HTTPS.')
  url.searchParams.set('matchId', matchId)
  url.searchParams.set('since', String(since))
  return url.toString()
}
