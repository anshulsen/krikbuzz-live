import { useEffect, useState } from 'react'
import { ApiError } from '../lib/api'

export function useRemoteResource<T>(load: () => Promise<T>, key: string) {
  const [resource, setResource] = useState<{ key: string; value: T | null; loading: boolean; error: Error | null }>({ key: '', value: null, loading: true, error: null })
  const [revision, setRevision] = useState(0)
  useEffect(() => {
    let active = true
    setResource({ key, value: null, loading: true, error: null })
    void load().then((value) => { if (active) setResource({ key, value, loading: false, error: null }) }).catch((caught: unknown) => {
      if (active) setResource({ key, value: null, loading: false, error: caught instanceof Error ? caught : new Error('The request failed.') })
    })
    return () => { active = false }
  }, [key, load, revision])
  const current = resource.key === key ? resource : null
  return { value: current?.value ?? null, loading: current?.loading ?? true, error: current?.error ?? null, retry: () => setRevision((value) => value + 1) }
}

export function resourceError(error: Error | null) {
  if (error instanceof ApiError && error.status === 0) return 'offline' as const
  if (error instanceof ApiError && error.status === 404) return 'not-found' as const
  return 'error' as const
}
