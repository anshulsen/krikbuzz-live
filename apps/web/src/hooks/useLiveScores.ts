import { useCallback, useEffect, useRef, useState } from 'react'
import { ApiError, getBallsAfter, getMatchSnapshot, getMatches, matchWebSocketUrl, type BallRecord, type MatchListItem } from '../lib/api'
import { isAwaitingSimulatedCycle, mergeMatchRefresh, sequenceDecision } from '../lib/live-scores'

type BallEnvelope = { type: 'ball'; matchId: string; seq: number; ball: BallRecord }
type LiveStatus = 'connecting' | 'connected' | 'offline' | 'disconnected'

function isBallEnvelope(value: unknown): value is BallEnvelope {
  if (!value || typeof value !== 'object') return false
  const event = value as Partial<BallEnvelope>
  return event.type === 'ball' && typeof event.matchId === 'string' && Number.isSafeInteger(event.seq)
}

export function useLiveScores() {
  const [matches, setMatches] = useState<MatchListItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [online, setOnline] = useState(() => typeof navigator === 'undefined' || navigator.onLine)
  const [socketStatus, setSocketStatus] = useState<LiveStatus>('connecting')
  const [lastBall, setLastBall] = useState<{ matchId: string; seq: number; kind: 'boundary' | 'wicket' | 'ordinary' } | null>(null)
  const sequenceByMatch = useRef(new Map<string, number>())
  const matchesRef = useRef(matches)
  matchesRef.current = matches

  const refresh = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      const next = await getMatches()
      setMatches((current) => {
        const merged = mergeMatchRefresh(current, next)
        for (const match of merged) sequenceByMatch.current.set(match.id, Math.max(sequenceByMatch.current.get(match.id) ?? 0, match.latestBallSeq))
        return merged
      })
    } catch (cause) {
      setError(cause instanceof ApiError && cause.status === 0
        ? 'The match service is offline. Check your connection and try again.'
        : cause instanceof Error ? cause.message : 'Could not load matches.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void refresh() }, [refresh])

  useEffect(() => {
    if (!isAwaitingSimulatedCycle(matches)) return
    const timer = window.setTimeout(() => { void refresh() }, 2_000)
    return () => window.clearTimeout(timer)
  }, [matches, refresh])

  const liveMatchKey = matches.filter((match) => match.status === 'LIVE').map((match) => match.id).join('|')

  useEffect(() => {
    const onOnline = () => { setOnline(true); void refresh() }
    const onOffline = () => { setOnline(false); setSocketStatus('offline') }
    window.addEventListener('online', onOnline)
    window.addEventListener('offline', onOffline)
    return () => {
      window.removeEventListener('online', onOnline)
      window.removeEventListener('offline', onOffline)
    }
  }, [refresh])

  useEffect(() => {
    const liveMatches = matchesRef.current.filter((match) => match.status === 'LIVE')
    if (!online || liveMatches.length === 0) {
      setSocketStatus(online ? 'disconnected' : 'offline')
      return
    }
    let stopped = false
    const sockets: WebSocket[] = []
    const timers: number[] = []

    const connect = (match: MatchListItem, attempt = 0) => {
      if (stopped || !navigator.onLine) return
      const socket = new WebSocket(matchWebSocketUrl(match.id, sequenceByMatch.current.get(match.id) ?? match.latestBallSeq))
      sockets.push(socket)
      socket.onopen = () => setSocketStatus('connected')
      socket.onmessage = (message) => {
        let payload: unknown
        try { payload = JSON.parse(message.data as string) } catch { return }
        if (!isBallEnvelope(payload) || (match.id !== 'demo' && payload.matchId !== match.id)) return
        const previous = sequenceByMatch.current.get(match.id) ?? 0
        const decision = sequenceDecision(previous, payload.seq)
        if (decision === 'duplicate') return

        const applyEvent = (event: BallRecord) => {
          const current = sequenceByMatch.current.get(match.id) ?? 0
          if (event.seq <= current) return
          sequenceByMatch.current.set(match.id, event.seq)
          setLastBall({
            matchId: match.id,
            seq: event.seq,
            kind: event.wicketType ? 'wicket' : event.totalRuns >= 4 && !event.extraType ? 'boundary' : 'ordinary',
          })
          setMatches((currentMatches) => currentMatches.map((item) => item.id === match.id
            ? { ...item, latestBallSeq: event.seq }
            : item))
        }

        const refreshMatch = async () => {
          const snapshot = await getMatchSnapshot(match.id)
          setMatches((currentMatches) => currentMatches.map((item) => {
            if (item.id !== match.id) return item
            const snapshotSequence = snapshot.match.nextBallSeq - 1
            if (snapshotSequence < item.latestBallSeq) return item
            const winnerTeam = snapshot.match.winnerTeamId === item.teamA.id ? item.teamA
              : snapshot.match.winnerTeamId === item.teamB.id ? item.teamB : null
            return {
              ...item,
              status: snapshot.match.status,
              currentInningsNumber: snapshot.match.currentInningsNumber,
              innings: snapshot.innings,
              resultType: snapshot.match.resultType,
              winnerTeam,
              resultSummary: snapshot.match.resultSummary,
              result: snapshot.result,
              latestBallSeq: snapshotSequence,
            }
          }))
        }

        if (decision === 'gap') {
          void getBallsAfter(match.id, previous).then((balls) => {
            for (const ball of balls) applyEvent(ball)
            if (payload.seq > (sequenceByMatch.current.get(match.id) ?? 0)) applyEvent(payload.ball)
            return refreshMatch()
          }).catch(() => { void refreshMatch() })
        } else {
          applyEvent(payload.ball)
          void refreshMatch().catch(() => undefined)
        }
      }
      socket.onclose = () => {
        if (stopped) return
        setSocketStatus(navigator.onLine ? 'disconnected' : 'offline')
        const delay = Math.min(1_000 * 2 ** attempt, 15_000)
        const timer = window.setTimeout(() => connect(match, attempt + 1), delay)
        timers.push(timer)
      }
      socket.onerror = () => socket.close()
    }
    liveMatches.forEach((match) => connect(match))
    return () => {
      stopped = true
      sockets.forEach((socket) => socket.close())
      timers.forEach(window.clearTimeout)
    }
  }, [liveMatchKey, online])

  return { matches, loading, error, online, socketStatus, lastBall, refresh }
}
