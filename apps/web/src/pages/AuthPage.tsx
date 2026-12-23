import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { useAuth } from '../auth/useAuth'
import { ApiError } from '../lib/api'

export function AuthPage() {
  const { authenticate } = useAuth()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const [mode, setMode] = useState<'login' | 'signup'>('login')
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const requestedReturn = params.get('returnTo') ?? '/'
  const returnTo = requestedReturn.startsWith('/') && !requestedReturn.startsWith('//') ? requestedReturn : '/'
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault(); setBusy(true); setError('')
    try {
      await authenticate(mode, { ...(mode === 'signup' ? { name: name.trim() } : {}), email: email.trim(), password })
      navigate(returnTo, { replace: true })
    } catch (caught) {
      const apiError = caught instanceof ApiError ? caught : null
      setError(apiError?.code === 'EMAIL_EXISTS' ? 'That email is already registered. Sign in instead.' : apiError?.status === 401 ? 'Email or password is incorrect.' : apiError?.status === 0 ? 'Krikbuzz could not be reached. Check your connection and try again.' : apiError?.message ?? 'Could not complete this request. Try again.')
    } finally { setBusy(false) }
  }
  return <section className="auth-page" aria-labelledby="auth-title">
    <Link className="back-link" to={returnTo}>← Return to match</Link>
    <p className="eyebrow">Krikbuzz Fan Zone</p>
    <h1 id="auth-title">{mode === 'login' ? 'Welcome back' : 'Join the conversation'}</h1>
    <p className="auth-intro">Sign in to predict, follow the leaderboard, chat and ask about this match.</p>
    <form className="auth-form" onSubmit={(event) => void submit(event)}>
      {mode === 'signup' && <label>Name<input name="name" type="text" autoComplete="name" minLength={1} maxLength={80} required value={name} onChange={(event) => setName(event.target.value)} /></label>}
      <label>Email<input name="email" type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} /></label>
      <label>Password<input name="password" type="password" autoComplete={mode === 'login' ? 'current-password' : 'new-password'} minLength={mode === 'signup' ? 8 : 1} maxLength={72} required value={password} onChange={(event) => setPassword(event.target.value)} /></label>
      {error && <p className="auth-error" role="alert">{error}</p>}
      <button type="submit" disabled={busy}>{busy ? 'Please wait…' : mode === 'login' ? 'Sign in' : 'Create account'}</button>
    </form>
    <p className="auth-switch">{mode === 'login' ? 'New to Krikbuzz?' : 'Already have an account?'} <button type="button" onClick={() => { setMode(mode === 'login' ? 'signup' : 'login'); setError('') }}>{mode === 'login' ? 'Create an account' : 'Sign in'}</button></p>
  </section>
}
