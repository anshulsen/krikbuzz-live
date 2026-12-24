import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { CountryFlag } from '../components/CountryFlag'
import { EmptyState, ErrorState, LoadingState, OfflineState } from '../components/feedback/ResourceState'
import { ApiError, getBallsAfter, getCommentary, getMatchSnapshot, getMatches, matchWebSocketUrl, type BallRecord, type CommentaryRecord, type MatchSnapshot, type TeamSummary } from '../lib/api'
import { commentarySourceLabel, mergeBallHistory, nextBallHasGap, resolveCurrentDeliveries } from '../lib/match-centre'
import { getChatHistory, type ChatMessage } from '../lib/fanzone-api'
import { FanZone } from '../components/fanzone/FanZone'

type Panel = 'commentary' | 'scorecard' | 'fanzone'
type EventEnvelope = { type: string; matchId?: string; seq?: number; ball?: BallRecord; commentary?: CommentaryRecord; commentaryId?: string; ballId?: string; ballSeq?: number; message?: ChatMessage; inningsId?: string; overIndex?: number }

function sourceName(source: MatchSnapshot['match']['source']) { return source === 'SIMULATED' ? 'Simulated' : source === 'HISTORICAL' ? 'Historical' : 'Official' }
function teamName(team: TeamSummary) { return <span className="team-label"><CountryFlag team={team} /><span>{team.name}</span></span> }
function ballLabel(ball: BallRecord) {
  const over = ball.overIndex === undefined ? null : `${Math.floor(ball.overIndex)}.${ball.deliveryIndex ?? 0}`
  if (ball.wicketType) return `${over ? `${over} · ` : ''}WICKET · ${ball.wicketType.replaceAll('_', ' ').toLowerCase()}`
  if (ball.extraType) return `${over ? `${over} · ` : ''}${ball.extraType.replaceAll('_', ' ').toLowerCase()} · ${ball.totalRuns} ${ball.totalRuns === 1 ? 'run' : 'runs'}`
  return `${over ? `${over} · ` : ''}${ball.totalRuns === 0 ? 'No run' : `${ball.totalRuns} ${ball.totalRuns === 1 ? 'run' : 'runs'}`}`
}

function useMatchCentre(matchId: string) {
  const [snapshot, setSnapshot] = useState<MatchSnapshot | null>(null)
  const [balls, setBalls] = useState<BallRecord[]>([])
  const [commentaries, setCommentaries] = useState<CommentaryRecord[]>([])
  const [chatMessages, setChatMessages] = useState<ChatMessage[]>([])
  const [chatError, setChatError] = useState<Error | null>(null)
  const [leaderboardVersion, setLeaderboardVersion] = useState(0)
  const [settlement, setSettlement] = useState<{ inningsId: string; overIndex: number } | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<ApiError | Error | null>(null)
  const [online, setOnline] = useState(typeof navigator === 'undefined' || navigator.onLine)
  const [socketState, setSocketState] = useState<'connecting' | 'connected' | 'reconnecting'>('connecting')
  const [cycleVersion, setCycleVersion] = useState(0)
  const persistedMatchIdRef = useRef<string | null>(null)
  const seqRef = useRef(0)
  const onlineRef = useRef(online)
  const snapshotSeqRef = useRef(0)
  const snapshotRef = useRef(snapshot)
  snapshotRef.current = snapshot
  const retryRef = useRef(0)
  const retryTimer = useRef<number | undefined>(undefined)
  const refreshSnapshot = useCallback(async () => {
    const fresh = await getMatchSnapshot(matchId)
    if (matchId === 'demo' && persistedMatchIdRef.current && persistedMatchIdRef.current !== fresh.match.id) {
      persistedMatchIdRef.current = fresh.match.id
      setCycleVersion((value) => value + 1)
      return
    }
    const seq = Math.max(0, fresh.match.nextBallSeq - 1)
    if (seq >= snapshotSeqRef.current && seq >= seqRef.current) {
      snapshotSeqRef.current = seq
      setSnapshot(fresh)
    }
  }, [matchId])
  const refreshScoreSummary = useCallback(async (ball: BallRecord) => {
    if (matchId === 'demo' && persistedMatchIdRef.current && ball.matchId !== persistedMatchIdRef.current) {
      await refreshSnapshot()
      return
    }
    const summaries = await getMatches()
    const summary = summaries.find((item) => item.id === matchId || item.id === persistedMatchIdRef.current)
    if (!summary) return
    const sequence = summary.latestBallSeq
    if (sequence < snapshotSeqRef.current) return
    snapshotSeqRef.current = sequence
    const previous = snapshotRef.current
    const currentInnings = previous?.innings.find((entry) => entry.inningsNumber === previous.match.currentInningsNumber)
    const updatedInnings = summary.innings.find((entry) => entry.inningsNumber === summary.currentInningsNumber)
    const finalDemoOverStarted = previous?.match.format === 'T20'
      && summary.currentInningsNumber === 2
      && updatedInnings?.score.completedOvers === 19
      && updatedInnings.score.ballsInCurrentOver > 0
    const refreshDetailedSnapshot = Boolean(previous && (
      previous.match.status !== summary.status
      || previous.match.currentInningsNumber !== summary.currentInningsNumber
      || finalDemoOverStarted
      || (currentInnings && updatedInnings && (
        currentInnings.score.completedOvers !== updatedInnings.score.completedOvers
        || currentInnings.score.status !== updatedInnings.score.status
      ))
    ))
    setSnapshot((current) => current ? {
      ...current,
      match: {
        ...current.match,
        status: summary.status,
        currentInningsNumber: summary.currentInningsNumber,
        resultType: summary.resultType,
        winnerTeamId: summary.winnerTeam?.id ?? null,
        resultSummary: summary.resultSummary,
        nextBallSeq: sequence + 1,
      },
      innings: current.innings.map((entry) => {
        const updated = summary.innings.find((item) => item.inningsNumber === entry.inningsNumber)
        return updated ? { ...entry, score: updated.score } : entry
      }),
      result: summary.result,
    } : current)
    if (refreshDetailedSnapshot) await refreshSnapshot()
  }, [matchId, refreshSnapshot])

  useEffect(() => {
    if (matchId !== 'demo') return
    const timer = window.setInterval(() => { void refreshSnapshot().catch(() => undefined) }, 15_000)
    return () => window.clearInterval(timer)
  }, [matchId, refreshSnapshot])
  const refreshChat = useCallback(async () => {
    try {
      const page = await getChatHistory(matchId, 50)
      setChatMessages((current) => {
        const byId = new Map(current.map((message) => [message.id, message]))
        for (const message of page.messages) byId.set(message.id, message)
        return [...byId.values()].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
      })
      setChatError(null)
    } catch (caught) {
      const nextError = caught instanceof Error ? caught : new Error('Chat history is unavailable.')
      setChatError(nextError)
      throw nextError
    }
  }, [matchId])

  useEffect(() => {
    let disposed = false
    let socket: WebSocket | null = null
    let historyBusy = false
    let pendingBalls: BallRecord[] = []
    const load = async () => {
      setLoading(true); setError(null)
      try {
        const initial = await getMatchSnapshot(matchId)
        if (disposed) return
        persistedMatchIdRef.current = initial.match.id
        const initialSeq = Math.max(0, initial.match.nextBallSeq - 1)
        snapshotSeqRef.current = initialSeq
        setSnapshot(initial)
        const [history, commentary] = await Promise.all([getBallsAfter(matchId, 0), getCommentary(matchId, 100)])
        if (disposed) return
        const ordered = history.sort((a, b) => a.seq - b.seq)
        seqRef.current = history.reduce((max, ball) => Math.max(max, ball.seq), initialSeq)
        setBalls(ordered)
        setCommentaries(commentary)
        setLoading(false)
        await refreshSnapshot().catch(() => undefined)
        void refreshChat().catch(() => undefined)
        connect()
      } catch (caught) {
        if (disposed) return
        setError(caught instanceof Error ? caught : new Error('Could not load this match.'))
        setLoading(false)
      }
    }
    const appendBall = (ball: BallRecord) => {
      if (ball.seq <= seqRef.current) return
      if (nextBallHasGap(seqRef.current, ball.seq)) {
        if (historyBusy) { pendingBalls.push(ball); return }
        historyBusy = true
        void getBallsAfter(matchId, seqRef.current).then((missing) => {
          if (disposed) return
          const replayedThrough = missing.reduce((max, item) => Math.max(max, item.seq), seqRef.current)
          setBalls((current) => {
            seqRef.current = replayedThrough
            return mergeBallHistory(current, missing)
          })
          void refreshSnapshot().catch(() => undefined)
          if (replayedThrough < ball.seq) socket?.close()
        }).catch(() => { setSocketState('reconnecting') }).finally(() => {
          historyBusy = false
          const pending = pendingBalls
          pendingBalls = []
          for (const item of pending.sort((a, b) => a.seq - b.seq)) appendBall(item)
        })
        return
      }
      seqRef.current = ball.seq
      setBalls((current) => mergeBallHistory(current, [ball]))
      void refreshScoreSummary(ball).catch(() => undefined)
    }
    function connect() {
      if (disposed || !onlineRef.current) return
      setSocketState(retryRef.current ? 'reconnecting' : 'connecting')
      const connection = new WebSocket(matchWebSocketUrl(matchId, seqRef.current))
      socket = connection
      connection.onopen = () => { retryRef.current = 0; setSocketState('connected'); void refreshChat().catch(() => undefined) }
      connection.onmessage = (message) => {
        let event: EventEnvelope
        try { event = JSON.parse(String(message.data)) as EventEnvelope } catch { return }
        if (event.type === 'ball' && event.ball && typeof event.seq === 'number') appendBall({ ...event.ball, seq: event.seq })
        if (event.type === 'ai_commentary' && event.commentary) setCommentaries((current) => current.some((item) => item.id === event.commentary?.id) ? current : [...current, event.commentary!].sort((a, b) => a.ballSeq - b.ballSeq))
        if (event.type === 'ai_commentary_superseded' && event.commentaryId) setCommentaries((current) => current.filter((item) => item.id !== event.commentaryId))
        if (event.type === 'chat_message' && event.message) setChatMessages((current) => {
          if (current.some((message) => message.id === event.message?.id)) return current
          return [...current, event.message!].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id))
        })
        if (event.type === 'leaderboard_update') {
          if (event.inningsId && typeof event.overIndex === 'number') setSettlement({ inningsId: event.inningsId, overIndex: event.overIndex })
          setLeaderboardVersion((version) => version + 1)
        }
      }
      connection.onclose = () => {
        if (disposed || !onlineRef.current || socket !== connection) return
        setSocketState('reconnecting')
        const delay = Math.min(1000 * 2 ** retryRef.current, 15000) + Math.random() * 300
        retryRef.current += 1
        retryTimer.current = window.setTimeout(connect, delay)
      }
      connection.onerror = () => connection.close()
    }
    const onlineHandler = () => { onlineRef.current = true; setOnline(true); retryRef.current = 0; window.clearTimeout(retryTimer.current); if (!socket || socket.readyState > WebSocket.OPEN) connect() }
    const offlineHandler = () => { onlineRef.current = false; setOnline(false); setSocketState('reconnecting'); socket?.close() }
    window.addEventListener('online', onlineHandler); window.addEventListener('offline', offlineHandler)
    void load()
    return () => { disposed = true; window.removeEventListener('online', onlineHandler); window.removeEventListener('offline', offlineHandler); window.clearTimeout(retryTimer.current); socket?.close() }
  }, [matchId, refreshSnapshot, refreshScoreSummary, refreshChat, cycleVersion])

  return { snapshot, balls, commentaries, chatMessages, chatError, refreshChat, leaderboardVersion, settlement, loading, error, online, socketState, retry: refreshSnapshot }
}

export function MatchCentrePage() {
  const { id = '' } = useParams()
  const { snapshot, balls, commentaries, chatMessages, chatError, refreshChat, leaderboardVersion, settlement, loading, error, online, socketState, retry } = useMatchCentre(id)
  const [searchParams, setSearchParams] = useSearchParams()
  const requestedPanel = searchParams.get('section')
  const initialPanel: Panel = requestedPanel === 'scorecard' || requestedPanel === 'fanzone' ? requestedPanel : 'commentary'
  const [panel, setPanel] = useState<Panel>(initialPanel)
  const [inningsNumber, setInningsNumber] = useState(1)
  const selectedCycleRef = useRef<string | null>(null)
  const snapshotMatchId = snapshot?.match.id
  useEffect(() => {
    if (!snapshotMatchId) return
    if (selectedCycleRef.current && selectedCycleRef.current !== snapshotMatchId) setInningsNumber(1)
    selectedCycleRef.current = snapshotMatchId
  }, [snapshotMatchId])
  const tabs = useRef<Array<HTMLButtonElement | null>>([])
  const innings = snapshot?.innings.find((entry) => entry.inningsNumber === inningsNumber) ?? snapshot?.innings.find((entry) => entry.inningsNumber === snapshot.match.currentInningsNumber) ?? snapshot?.innings.at(-1)
  useEffect(() => { setPanel(initialPanel) }, [initialPanel])
  const selectedBalls = useMemo(() => {
    const current = resolveCurrentDeliveries(balls)
    return innings?.id ? current.filter((ball) => ball.inningsId === innings.id) : current
  }, [balls, innings])
  if (loading) return <div className="match-centre"><Link className="back-link" to="/">← Live scores</Link><LoadingState title="Loading match centre" /></div>
  if (error instanceof ApiError && error.status === 404) return <div className="match-centre"><Link className="back-link" to="/">← Live scores</Link><EmptyState title="Match not found" description="This match is no longer available in the Krikbuzz match centre." /></div>
  if (!snapshot) return <div className="match-centre"><Link className="back-link" to="/">← Live scores</Link>{error?.name === 'ApiError' && (error as ApiError).status === 0 ? <OfflineState onRetry={() => void retry()} /> : <ErrorState title="Match unavailable" description={error?.message} onRetry={() => void retry()} />}</div>
  const { match } = snapshot
  const live = match.status === 'LIVE'
  const current = snapshot.innings.find((item) => item.inningsNumber === match.currentInningsNumber) ?? snapshot.innings.at(-1)
  const headingStatus = match.status === 'SCHEDULED' ? 'Upcoming' : match.status === 'COMPLETED' ? 'Completed' : match.status === 'ABANDONED' ? 'Abandoned' : 'Live'
  return <div className="match-centre">
    <Link className="back-link" to="/">← Live scores</Link>
    {!online && <OfflineState />}
    <header className="centre-scoreboard">
      <div className="centre-scoreboard__meta"><span className={`source-tag source-tag--${match.source.toLowerCase()}`}>{sourceName(match.source)}</span><span>{match.format}</span><span className={`centre-status${live ? ' centre-status--live' : ''}`}>{live && <i className="live-label__dot" aria-hidden="true" />}{headingStatus}</span></div>
      <div className="centre-scoreboard__teams"><div>{teamName(match.teamA)}{scoreFor(snapshot, match.teamA.id)}</div><span className="centre-scoreboard__versus">v</span><div>{teamName(match.teamB)}{scoreFor(snapshot, match.teamB.id)}</div></div>
      {current && <div className="centre-innings"><strong>{current.battingTeam.name} batting</strong><span>Innings {current.inningsNumber}</span><span>{current.score.overs} overs</span>{current.score.runRate !== null && <span>RR {current.score.runRate.toFixed(2)}</span>}{current.score.targetRuns !== null && <span>Target {current.score.targetRuns}</span>}</div>}
      <p className="centre-result">{match.resultSummary ?? (current?.score.runsRequired !== null && current?.score.runsRequired !== undefined ? `${current.score.runsRequired} needed` : live ? 'Match in progress' : match.status === 'SCHEDULED' ? 'Match has not started' : headingStatus)}</p>
      <p className="centre-venue">{match.venue}</p>
      <div className="centre-connection" role="status"><i className={`centre-connection__dot centre-connection__dot--${online ? socketState : 'offline'}`} />{!online ? 'Offline' : socketState === 'connected' ? 'Live updates connected' : socketState === 'connecting' ? 'Connecting to live updates' : 'Reconnecting live updates'}</div>
    </header>

    <div className="centre-tabs" role="tablist" aria-label="Match information">
      {(['commentary', 'scorecard', 'fanzone'] as const).map((item, index) => <button ref={(element) => { tabs.current[index] = element }} type="button" role="tab" id={`centre-tab-${item}`} aria-controls={`centre-panel-${item}`} aria-selected={panel === item} tabIndex={panel === item ? 0 : -1} onClick={() => { setPanel(item); setSearchParams(item === 'commentary' ? {} : { section: item }, { replace: true }) }} onKeyDown={(event) => { if (event.key === 'ArrowRight' || event.key === 'ArrowLeft' || event.key === 'Home' || event.key === 'End') { event.preventDefault(); const next = event.key === 'Home' ? 0 : event.key === 'End' ? 2 : (index + (event.key === 'ArrowRight' ? 1 : -1) + 3) % 3; const nextPanel = (['commentary', 'scorecard', 'fanzone'] as const)[next]!; setPanel(nextPanel); setSearchParams(nextPanel === 'commentary' ? {} : { section: nextPanel }, { replace: true }); tabs.current[next]?.focus() } }}>{item === 'fanzone' ? 'Fan Zone' : item === 'commentary' ? 'Commentary' : 'Scorecard'}</button>)}
    </div>

    {panel === 'commentary' ? <section className="centre-panel" id="centre-panel-commentary" role="tabpanel" aria-labelledby="centre-tab-commentary" tabIndex={0}>
      <div className="centre-section-heading"><div><p className="eyebrow">Ball by ball</p><h2>Commentary</h2></div><span>{selectedBalls.length ? `${selectedBalls.length} deliveries` : 'No deliveries yet'}</span></div>
      {selectedBalls.length === 0 ? <EmptyState title={live ? 'Waiting for the first delivery' : 'No deliveries recorded'} description={live ? 'Persisted ball events will appear here in sequence.' : 'This match has no persisted ball events yet.'} /> : <ol className="delivery-list">{[...selectedBalls].reverse().map((ball) => <li className={`delivery${ball.wicketType ? ' delivery--wicket' : ball.totalRuns === 4 || ball.totalRuns === 6 ? ' delivery--boundary' : ''}`} key={ball.seq}><span className="delivery__over">{ball.overIndex === undefined ? 'Ball' : `${ball.overIndex}.${ball.deliveryIndex ?? '–'}`}</span><span className="delivery__marker" aria-hidden="true">{ball.wicketType ? 'W' : ball.totalRuns}</span><div className="delivery__description"><strong>{ballLabel(ball)}</strong>{commentaries.filter((item) => item.ballSeq === ball.seq).map((item) => <p className="ai-commentary" key={item.id}><span>{commentarySourceLabel(item.source)}</span>{item.text}</p>)}</div></li>)}</ol>}
    </section> : panel === 'scorecard' ? <section className="centre-panel" id="centre-panel-scorecard" role="tabpanel" aria-labelledby="centre-tab-scorecard" tabIndex={0}>
      <div className="centre-section-heading"><div><p className="eyebrow">Innings breakdown</p><h2>Scorecard</h2></div></div>
      {snapshot.innings.length > 0 && <div className="innings-switch" aria-label="Select innings">{snapshot.innings.map((item) => <button key={item.inningsNumber} type="button" aria-pressed={(innings?.inningsNumber ?? inningsNumber) === item.inningsNumber} onClick={() => setInningsNumber(item.inningsNumber)}>{item.battingTeam.shortName} · Innings {item.inningsNumber}</button>)}</div>}
      {innings ? <><div className="scorecard-summary"><strong>{innings.score.totalRuns}/{innings.score.wickets}</strong><span>{innings.score.overs} overs</span><span>Run rate {innings.score.runRate?.toFixed(2) ?? '—'}</span><span>Extras {innings.score.extras.total}</span></div><div className="extras-line"><strong>Extras</strong><span>{innings.score.extras.total} (Wd {innings.score.extras.wide}, Nb {innings.score.extras.noBall}, B {innings.score.extras.bye}, LB {innings.score.extras.legBye}{innings.score.extras.penalty ? `, Pen ${innings.score.extras.penalty}` : ''})</span></div><ScorecardTable innings={innings} /></> : <EmptyState title="No innings scorecard yet" description="An innings summary will appear once the match has persisted innings data." />}
    </section> : <div id="centre-panel-fanzone" role="tabpanel" aria-labelledby="centre-tab-fanzone" tabIndex={0}><FanZone matchId={id} snapshot={snapshot} online={online} chatMessages={chatMessages} chatError={chatError} refreshChat={refreshChat} leaderboardVersion={leaderboardVersion} settlement={settlement} /></div>}
  </div>
}

function ScorecardTable({ innings }: { innings: MatchSnapshot['innings'][number] }) {
  const figures = innings.scorecard
  return <>
    <div className="scorecard-block"><h3>Batting · {innings.battingTeam.name}</h3>{figures.batting.length ? <table className="scorecard-table"><thead><tr><th scope="col">Batter</th><th scope="col">R</th><th scope="col">B</th><th scope="col">4s</th><th scope="col">6s</th><th scope="col">SR</th></tr></thead><tbody>{figures.batting.map((row) => <tr key={row.playerId}><th scope="row"><strong>{row.name ?? 'Player unavailable'}</strong><small>{row.dismissal ?? 'not out'}</small></th><td>{row.runs}</td><td>{row.balls}</td><td>{row.fours}</td><td>{row.sixes}</td><td>{row.strikeRate?.toFixed(2) ?? '—'}</td></tr>)}</tbody></table> : <p className="scorecard-note">No persisted batting deliveries yet.</p>}</div>
    <div className="scorecard-block"><h3>Bowling · {innings.bowlingTeam.name}</h3>{figures.bowling.length ? <table className="scorecard-table"><thead><tr><th scope="col">Bowler</th><th scope="col">O</th><th scope="col">M</th><th scope="col">R</th><th scope="col">W</th><th scope="col">Econ</th></tr></thead><tbody>{figures.bowling.map((row) => <tr key={row.playerId}><th scope="row">{row.name ?? 'Player unavailable'}</th><td>{row.overs}</td><td>{row.maidens}</td><td>{row.runs}</td><td>{row.wickets}</td><td>{row.economy?.toFixed(2) ?? '—'}</td></tr>)}</tbody></table> : <p className="scorecard-note">No persisted bowling deliveries yet.</p>}</div>
    {figures.fallOfWickets.length > 0 && <div className="scorecard-block"><h3>Fall of wickets</h3><p className="fall-of-wickets">{figures.fallOfWickets.map((row) => `${row.wicket}-${row.score} (${row.playerName ?? 'Player unavailable'}, ${row.overs})`).join(' · ')}</p></div>}
  </>
}

function scoreFor(snapshot: MatchSnapshot, teamId: string) {
  const item = snapshot.innings.find((entry) => entry.battingTeam.id === teamId)
  return item ? <strong className="centre-team-score">{item.score.totalRuns}<small>/{item.score.wickets}</small><span>{item.score.overs}</span></strong> : <strong className="centre-team-score centre-team-score--empty">—</strong>
}
