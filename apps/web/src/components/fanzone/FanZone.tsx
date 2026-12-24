import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react'
import { Link, useLocation } from 'react-router-dom'
import { useAuth } from '../../auth/useAuth'
import { EmptyState, ErrorState, LoadingState, OfflineState } from '../feedback/ResourceState'
import { ApiError, type MatchSnapshot } from '../../lib/api'
import { askMatch, getLeaderboard, getMyPrediction, sendChatMessage, submitPrediction, type ChatMessage, type LeaderboardEntry, type MatchAnswer, type PredictionBucket, type UserPrediction } from '../../lib/fanzone-api'

type FanPanel = 'predict' | 'leaderboard' | 'chat' | 'ask'
type SettlementNotice = { inningsId: string; overIndex: number } | null
type Props = {
  matchId: string
  snapshot: MatchSnapshot
  online: boolean
  chatMessages: ChatMessage[]
  chatError: Error | null
  refreshChat: () => Promise<void>
  leaderboardVersion: number
  settlement: SettlementNotice
}

const buckets: PredictionBucket[] = ['0-5', '6-10', '11+']
const predictionKey = (innings: number, over: number) => `${innings}:${over}`

function authLink(returnTo: string) { return `/auth?returnTo=${encodeURIComponent(returnTo)}` }

export function FanZone({ matchId, snapshot, online, chatMessages, chatError, refreshChat, leaderboardVersion, settlement }: Props) {
  const { session } = useAuth()
  const location = useLocation()
  const returnTo = `${location.pathname}?section=fanzone`
  const [panel, setPanel] = useState<FanPanel>('predict')
  const [predictions, setPredictions] = useState<Record<string, UserPrediction>>({})
  const [predictionLoading, setPredictionLoading] = useState(false)
  const [predictionBusy, setPredictionBusy] = useState(false)
  const [selectedBucket, setSelectedBucket] = useState<PredictionBucket | null>(null)
  const [predictionMessage, setPredictionMessage] = useState('')
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[]>([])
  const [leaderboardLoading, setLeaderboardLoading] = useState(false)
  const [leaderboardError, setLeaderboardError] = useState<Error | null>(null)
  const [draft, setDraft] = useState('')
  const [chatBusy, setChatBusy] = useState(false)
  const [chatMessage, setChatMessage] = useState('')
  const [question, setQuestion] = useState('')
  const [asking, setAsking] = useState(false)
  const [answer, setAnswer] = useState<MatchAnswer | null>(null)
  const [askError, setAskError] = useState<{ kind: 'unsupported' | 'unavailable' | 'error'; message: string } | null>(null)
  const chatListRef = useRef<HTMLOListElement>(null)
  const fanTabs = useRef<Array<HTMLButtonElement | null>>([])
  const opportunity = snapshot.match.predictionOpportunity
  const targetOver = opportunity ? opportunity.over - 1 : null
  const opportunityMatchId = opportunity?.matchId
  const predictionMatchId = opportunityMatchId ?? matchId
  const predictionClosed = !opportunity || targetOver === null
  const currentPrediction = opportunity && targetOver !== null ? predictions[`${predictionKey(opportunity.inningsNumber, targetOver)}:${predictionMatchId}`] : undefined
  const previousPrediction = opportunity && targetOver !== null && targetOver > 0 ? predictions[`${predictionKey(opportunity.inningsNumber, targetOver - 1)}:${predictionMatchId}`] : undefined
  const inningsNumber = opportunity?.inningsNumber
  const inningsId = opportunity?.inningsId

  const loadPrediction = useCallback(async (apiMatchId: string, inningsNumber: number, over: number, token: string) => {
    const result = await getMyPrediction(token, apiMatchId, inningsNumber, over)
    const key = `${predictionKey(inningsNumber, over)}:${apiMatchId}`
    if (result.prediction) setPredictions((current) => ({ ...current, [key]: result.prediction! }))
    else setPredictions((current) => { const next = { ...current }; delete next[key]; return next })
  }, [])

  useEffect(() => {
    if (!session || session.user.role !== 'FAN' || inningsNumber === undefined || targetOver === null || !opportunityMatchId) return
    let active = true
    setPredictionLoading(true)
    const overs = [...new Set([targetOver, Math.max(0, targetOver - 1)])]
    void Promise.all(overs.map((over) => getMyPrediction(session.token, opportunityMatchId, inningsNumber, over))).then((results) => {
      if (!active) return
      setPredictions((current) => {
        const next = { ...current }
        results.forEach((result, index) => {
          const key = `${predictionKey(inningsNumber, overs[index]!)}:${opportunityMatchId}`
          if (result.prediction) next[key] = result.prediction
          else delete next[key]
        })
        return next
      })
      setPredictionMessage('')
    }).catch((error: unknown) => {
      if (active) setPredictionMessage(error instanceof ApiError && error.status === 401 ? 'Your session expired. Sign in again to view your prediction.' : 'Your prediction could not be loaded. Try refreshing this section.')
    }).finally(() => { if (active) setPredictionLoading(false) })
    return () => { active = false }
  }, [session, inningsId, inningsNumber, targetOver, opportunityMatchId])

  useEffect(() => {
    if (!settlement || !session || session.user.role !== 'FAN') return
    const settledInnings = snapshot.innings.find((item) => item.id === settlement.inningsId)
    if (settledInnings) void loadPrediction(snapshot.match.id, settledInnings.inningsNumber, settlement.overIndex, session.token).catch(() => undefined)
  }, [settlement, session, snapshot.innings, snapshot.match.id, loadPrediction])

  const refreshLeaderboard = useCallback(async () => {
    setLeaderboardLoading(true); setLeaderboardError(null)
    try { setLeaderboard((await getLeaderboard(snapshot.match.id)).leaderboard) }
    catch (caught) { setLeaderboardError(caught instanceof Error ? caught : new Error('Leaderboard is unavailable.')) }
    finally { setLeaderboardLoading(false) }
  }, [snapshot.match.id])
  useEffect(() => { void refreshLeaderboard() }, [refreshLeaderboard, leaderboardVersion])

  useEffect(() => {
    const list = chatListRef.current
    if (list) list.scrollTop = list.scrollHeight
  }, [chatMessages.length, panel])

  const handlePrediction = async () => {
    if (!session || session.user.role !== 'FAN' || !opportunity || targetOver === null || !selectedBucket) return
    setPredictionBusy(true); setPredictionMessage('')
    try {
      const result = await submitPrediction(session.token, predictionMatchId, { innings: opportunity!.inningsNumber, over: targetOver, bucket: selectedBucket })
      setPredictions((current) => ({ ...current, [`${predictionKey(opportunity!.inningsNumber, targetOver)}:${predictionMatchId}`]: result.prediction }))
      setPredictionMessage('Prediction saved. It locks when the over starts; points appear after backend settlement.')
    } catch (caught) {
      const error = caught instanceof ApiError ? caught : null
      if (error?.code === 'OVER_STARTED' || error?.code === 'INNINGS_COMPLETED') setPredictionMessage(error.message)
      else if (error?.code === 'DUPLICATE_PREDICTION') {
        setPredictionMessage('A prediction already exists for this over. Reloading it now.')
        void loadPrediction(predictionMatchId, opportunity!.inningsNumber, targetOver, session.token).catch(() => undefined)
      } else setPredictionMessage(error?.status === 401 ? 'Your session expired. Sign in again to predict.' : error?.message ?? 'Prediction could not be submitted. Try again.')
    } finally { setPredictionBusy(false) }
  }

  const handleChat = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!session || session.user.role !== 'FAN' || !draft.trim()) return
    setChatBusy(true); setChatMessage('')
    try {
      const result = await sendChatMessage(session.token, matchId, draft.trim())
      setDraft('')
      setChatMessage('Message sent.')
      await refreshChat().catch(() => undefined)
      void result
    } catch (caught) {
      const error = caught instanceof ApiError ? caught : null
      setChatMessage(error?.status === 422 ? 'That message was rejected by moderation. Edit it and try again.' : error?.status === 429 ? 'Chat is rate limited right now. Wait briefly before sending another message.' : error?.status === 401 ? 'Your session expired. Sign in again to chat.' : error?.status === 0 ? 'You are offline. Your message was not sent; reconnect and try again.' : error?.message ?? 'Message could not be sent.')
    } finally { setChatBusy(false) }
  }

  const handleAsk = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (!session || !question.trim()) return
    setAsking(true); setAskError(null); setAnswer(null)
    try { setAnswer(await askMatch(session.token, matchId, question.trim())) }
    catch (caught) {
      const error = caught instanceof ApiError ? caught : null
      setAskError(error?.status === 422 ? { kind: 'unsupported', message: 'The stored match facts do not cover that question. Try asking about a recorded score, result, or named player.' } : error?.status === 503 ? { kind: 'unavailable', message: 'Ask the Match is temporarily unavailable. Try again later.' } : error?.status === 401 ? { kind: 'error', message: 'Your session expired. Sign in again to ask.' } : { kind: 'error', message: error?.message ?? 'Could not ask about this match.' })
    } finally { setAsking(false) }
  }

  const tabs: Array<{ id: FanPanel; label: string }> = [{ id: 'predict', label: 'Predict' }, { id: 'leaderboard', label: 'Leaderboard' }, { id: 'chat', label: 'Chat' }, { id: 'ask', label: 'Ask match' }]
  return <section className="fan-zone" aria-label="Fan Zone">
    <header className="fan-zone__heading"><div><p className="eyebrow">Follow the match together</p><h2>Fan Zone</h2></div><span>Predictions · chat · match Q&A</span></header>
    <div className="fan-tabs" role="tablist" aria-label="Fan Zone features">{tabs.map((item, index) => <button ref={(element) => { fanTabs.current[index] = element }} key={item.id} type="button" role="tab" id={`fan-tab-${item.id}`} aria-controls={`fan-panel-${item.id}`} aria-selected={panel === item.id} tabIndex={panel === item.id ? 0 : -1} onClick={() => setPanel(item.id)} onKeyDown={(event) => { if (event.key === 'ArrowRight' || event.key === 'ArrowLeft' || event.key === 'Home' || event.key === 'End') { event.preventDefault(); const next = event.key === 'Home' ? 0 : event.key === 'End' ? tabs.length - 1 : (index + (event.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length; setPanel(tabs[next]!.id); fanTabs.current[next]?.focus() } }}>{item.label}</button>)}</div>

    {panel === 'predict' && <section className="fan-panel" id="fan-panel-predict" role="tabpanel" aria-labelledby="fan-tab-predict">
      {predictionLoading && !currentPrediction && <LoadingState title="Checking your prediction" description="Reading your saved prediction from the match record…" />}
      {predictionClosed ? <EmptyState title="Predictions are closed" description="No next-over prediction window is open for this match right now." /> : <>
        {previousPrediction && <div className="settled-prediction" role="status"><strong>Over {previousPrediction.over} {previousPrediction.status === 'SETTLED' ? 'settled' : 'locked'}</strong><span>Your pick {previousPrediction.bucket} · {previousPrediction.status === 'SETTLED' ? `${previousPrediction.points} points` : 'points pending settlement'}</span></div>}
        <div className="prediction-prompt"><div><p className="eyebrow">Next over</p><h3>{opportunity!.battingTeam.name} · Over {opportunity!.over}</h3><p>Choose a runs bucket before the first delivery of this over.</p></div><span className="prediction-lock"><i aria-hidden="true" />{currentPrediction ? 'Prediction locked' : 'Open until first ball'}</span></div>
        {currentPrediction ? <div className="prediction-receipt"><div><small>Your pick</small><strong>{currentPrediction.bucket}</strong></div><div><small>{currentPrediction.status === 'SETTLED' ? 'Earned points' : 'Settlement'}</small><strong>{currentPrediction.status === 'SETTLED' ? currentPrediction.points : 'Pending'}</strong></div><p>{currentPrediction.status === 'SETTLED' ? 'Over settled from persisted deliveries.' : 'Your prediction is locked for this over. Points are assigned after backend settlement.'}</p></div> : <>
          <div className="prediction-buckets" role="group" aria-label="Choose expected runs for the over">{buckets.map((bucket) => <button key={bucket} type="button" aria-pressed={selectedBucket === bucket} disabled={predictionLoading || predictionBusy || !online || !session || session.user.role !== 'FAN'} onClick={() => setSelectedBucket(bucket)}>{bucket}<small>runs</small></button>)}</div>
          {!session ? <p className="fan-auth-callout">Sign in to make one prediction for this over. <Link to={authLink(returnTo)}>Sign in</Link></p> : session.user.role !== 'FAN' ? <p className="fan-auth-callout">Only FAN accounts can submit predictions.</p> : <button className="fan-primary-action" type="button" disabled={!selectedBucket || predictionLoading || predictionBusy || !online} onClick={() => void handlePrediction()}>{predictionLoading ? 'Checking saved pick…' : predictionBusy ? 'Saving…' : 'Lock prediction'}</button>}
        </>}
        {predictionMessage && <p className="fan-feedback" role="status">{predictionMessage}</p>}
        {!online && <p className="fan-feedback">Prediction submission is unavailable while disconnected.</p>}
      </>}
    </section>}

    {panel === 'leaderboard' && <section className="fan-panel" id="fan-panel-leaderboard" role="tabpanel" aria-labelledby="fan-tab-leaderboard">
      {leaderboardLoading && leaderboard.length === 0 ? <LoadingState title="Loading leaderboard" description="Reading persisted prediction points…" /> : leaderboardError ? <ErrorState title="Leaderboard unavailable" description={leaderboardError.message} onRetry={() => void refreshLeaderboard()} /> : leaderboard.length === 0 ? <EmptyState title="No leaderboard entries yet" description="Fans appear after they make a prediction for this match." /> : <>
        <p className="fan-data-note">Points reflect backend-settled predictions. Pending counts are not included in this leaderboard response.</p>
        <ol className="leaderboard-list">{leaderboard.map((entry) => { const name = session?.user.name; const sameName = Boolean(name) && leaderboard.filter((row) => row.displayName === name).length === 1; const isCurrent = sameName && entry.displayName === name; return <li className={isCurrent ? 'is-current-user' : ''} key={`${entry.rank}:${entry.displayName}`}><span className="leaderboard-rank">{entry.rank}</span><strong>{entry.displayName}{isCurrent && <small>You</small>}</strong><b>{entry.points}<small>pts</small></b></li> })}</ol>
      </>}
    </section>}

    {panel === 'chat' && <section className="fan-panel" id="fan-panel-chat" role="tabpanel" aria-labelledby="fan-tab-chat">
      <div className="chat-panel-heading"><div><h3>Match chat</h3><p>Fan messages are moderated before they appear.</p></div><button type="button" className="chat-refresh" onClick={() => void refreshChat()} disabled={chatBusy}>Refresh</button></div>
      {chatError && <ErrorState title="Chat history unavailable" description={chatError.message} onRetry={() => void refreshChat()} />}
      {chatMessages.length === 0 ? <EmptyState title="No messages yet" description="Start the match conversation with a short message." /> : <ol className="chat-messages" ref={chatListRef} aria-label="Match chat messages">{chatMessages.map((message) => <li key={message.id}><strong>{message.user.displayName}</strong><p>{message.text}</p><time dateTime={message.createdAt}>{new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(new Date(message.createdAt))}</time></li>)}</ol>}
      {!online && <div className="chat-offline"><OfflineState /></div>}
      {session?.user.role === 'FAN' ? <form className="chat-compose" onSubmit={(event) => void handleChat(event)}><label><span>Message</span><input name="message" type="text" autoComplete="off" maxLength={300} value={draft} onChange={(event) => setDraft(event.target.value)} placeholder="Add to the match chat…" /></label><button type="submit" disabled={!draft.trim() || chatBusy || !online}>{chatBusy ? 'Sending…' : 'Send'}</button></form> : <p className="fan-auth-callout">{session ? 'Only FAN accounts can send messages.' : <>Sign in as a fan to join the chat. <Link to={authLink(returnTo)}>Sign in</Link></>}</p>}
      <p className="chat-status" role="status">{chatMessage}{online ? ' · Live messages connected' : ' · Offline'}</p>
    </section>}

    {panel === 'ask' && <section className="fan-panel" id="fan-panel-ask" role="tabpanel" aria-labelledby="fan-tab-ask">
      <div className="ask-panel-heading"><p className="eyebrow">Grounded in recorded match data</p><h3>Ask the Match</h3><p>Answers use claims verified against this match’s saved facts.</p></div>
      {!session && <p className="fan-auth-callout">Sign in to ask about this match. <Link to={authLink(returnTo)}>Sign in</Link></p>}
      <form className="ask-form" onSubmit={(event) => void handleAsk(event)}><label><span>Your question</span><input name="question" type="text" maxLength={500} autoComplete="off" value={question} onChange={(event) => setQuestion(event.target.value)} placeholder="Ask about a recorded score or result…" /></label><button type="submit" disabled={!session || !question.trim() || asking}>{asking ? 'Checking match facts…' : 'Ask'}</button></form>
      {asking && <p className="ask-loading" role="status">Checking the stored match facts…</p>}
      {askError && <div className={`ask-response ask-response--${askError.kind}`} role="status"><strong>{askError.kind === 'unsupported' ? 'Not in the match data' : askError.kind === 'unavailable' ? 'Service temporarily unavailable' : 'Could not answer'}</strong><p>{askError.message}</p></div>}
      {answer && <div className="ask-response" aria-live="polite"><strong>{answer.claims?.length ? 'From match data' : 'Not in the match data'}</strong><p>{answer.answer}</p>{answer.claims?.length ? <ul>{answer.claims.map((claim) => <li key={claim.factId}>{claim.text}</li>)}</ul> : null}</div>}
    </section>}
  </section>
}
