import { useCallback, useMemo, useState, type ReactNode } from 'react'
import { apiRequest } from '../lib/api'
import { AuthContext, SESSION_KEY, type AuthSession } from './auth-context'

function readSession(): AuthSession | null {
  try {
    const raw = sessionStorage.getItem(SESSION_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as AuthSession
    return typeof parsed.token === 'string' && parsed.user?.id && parsed.user.role ? parsed : null
  } catch { return null }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<AuthSession | null>(readSession)
  const signOut = useCallback(() => { sessionStorage.removeItem(SESSION_KEY); setSession(null) }, [])
  const authenticate = useCallback(async (mode: 'login' | 'signup', input: { email: string; password: string; name?: string }) => {
    const endpoint = mode === 'login' ? '/api/auth/login' : '/api/auth/signup'
    const result = await apiRequest<AuthSession>(endpoint, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) })
    sessionStorage.setItem(SESSION_KEY, JSON.stringify(result))
    setSession(result)
  }, [])
  const value = useMemo(() => ({ session, authenticate, signOut }), [session, authenticate, signOut])
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}
