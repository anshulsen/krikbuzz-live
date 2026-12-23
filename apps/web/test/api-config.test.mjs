import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { buildApiUrl, buildMatchWebSocketUrl, resolveApiBaseUrl } from '../src/lib/api-config.ts'

describe('shared API URL configuration', () => {
  it('uses the configured production API origin and normalizes trailing slashes', () => {
    const base = resolveApiBaseUrl('https://api.krikbuzz.example///', false)
    assert.equal(base, 'https://api.krikbuzz.example')
    assert.equal(buildApiUrl(base, '/api/matches'), 'https://api.krikbuzz.example/api/matches')
  })

  it('uses localhost:5000 as the development fallback', () => {
    assert.equal(resolveApiBaseUrl(undefined, true), 'http://localhost:5000')
  })

  it('fails closed when a production API origin is missing or invalid', () => {
    assert.throws(() => resolveApiBaseUrl(undefined, false), /VITE_API_URL/)
    assert.throws(() => resolveApiBaseUrl('https://api.example/path', false), /HTTP\(S\) origin/)
  })

  it('maps HTTPS to WSS and retains match replay parameters', () => {
    const url = new URL(buildMatchWebSocketUrl('https://api.krikbuzz.example/', 'match one', 27))
    assert.equal(url.protocol, 'wss:')
    assert.equal(url.host, 'api.krikbuzz.example')
    assert.equal(url.pathname, '/ws')
    assert.equal(url.searchParams.get('matchId'), 'match one')
    assert.equal(url.searchParams.get('since'), '27')
  })

  it('maps HTTP to WS for local development', () => {
    const url = new URL(buildMatchWebSocketUrl('http://localhost:5000', 'demo', 0))
    assert.equal(url.protocol, 'ws:')
    assert.equal(url.host, 'localhost:5000')
  })
})
