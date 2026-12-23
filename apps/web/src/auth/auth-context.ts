import { createContext } from 'react'

export type AuthUser = { id: string; name: string; email: string; role: 'FAN' | 'ADMIN'; createdAt: string; updatedAt: string }
export type AuthSession = { token: string; user: AuthUser }
export type AuthContextValue = {
  session: AuthSession | null
  authenticate: (mode: 'login' | 'signup', input: { email: string; password: string; name?: string }) => Promise<void>
  signOut: () => void
}
export const AuthContext = createContext<AuthContextValue | null>(null)
export const SESSION_KEY = 'krikbuzz.session.v1'
