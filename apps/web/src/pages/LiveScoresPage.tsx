import { useMemo } from 'react'
import { Link } from 'react-router-dom'
import type { InningsScore, MatchListItem } from '../lib/api'
import { groupMatches } from '../lib/live-scores'
import { useLiveScores } from '../hooks/useLiveScores'
import { EmptyState, ErrorState, LoadingState, OfflineState } from '../components/feedback/ResourceState'
import { CountryFlag } from '../components/CountryFlag'

function TeamLabel({ team, short = false }: { team: MatchListItem['teamA']; short?: boolean }) {
  return <span className="team-label"><CountryFlag team={team} /><span>{short ? team.shortName : team.name}</span></span>
}

function sourceLabel(source: MatchListItem['source']) {
  return source === 'SIMULATED' ? 'Simulated' : source === 'HISTORICAL' ? 'Historical' : 'Official'
}

function displayInnings(match: MatchListItem) {
  if (match.currentInningsNumber !== null) {
    return match.innings.find((innings) => innings.inningsNumber === match.currentInningsNumber)
      ?? match.innings.at(-1)
  }
  return match.innings.at(-1)
}

function inningsLabel(inningsNumber: number, score: InningsScore) {
  const inning = inningsNumber === 1 ? '1st innings' : inningsNumber === 2 ? '2nd innings' : `${inningsNumber} innings`
  return `${inning} · ${score.overs} overs`
}

function MatchScore({ match, highlighted }: { match: MatchListItem; highlighted: boolean }) {
  const innings = displayInnings(match)
  const teamAInnings = match.innings.find((entry) => entry.battingTeam.id === match.teamA.id)
  const teamBInnings = match.innings.find((entry) => entry.battingTeam.id === match.teamB.id)
  const liveSide = match.currentInningsNumber === null ? null : match.innings.find((entry) => entry.inningsNumber === match.currentInningsNumber)?.battingTeam.id
  return (
    <div className={`match-score${highlighted ? ' match-score--updated' : ''}`}>
      {[{ team: match.teamA, score: teamAInnings?.score, id: 'a' }, { team: match.teamB, score: teamBInnings?.score, id: 'b' }].map(({ team, score, id }) => (
        <div className={`score-line${liveSide === team.id ? ' score-line--batting' : ''}`} key={id}>
          <span className="score-line__team" title={team.name}><TeamLabel team={team} short /></span>
          {score ? <span className="score-line__numbers"><strong>{score.totalRuns}<small>/{score.wickets}</small></strong><span>{score.overs}</span></span> : <span className="score-line__pending">—</span>}
        </div>
      ))}
      {innings && <p className="innings-context">{innings.battingTeam.shortName} batting · {inningsLabel(innings.inningsNumber, innings.score)}</p>}
    </div>
  )
}

function MatchRow({ match, lastBall }: { match: MatchListItem; lastBall: { matchId: string; seq: number; kind: 'boundary' | 'wicket' | 'ordinary' } | null }) {
  const live = match.status === 'LIVE'
  const eventKind = lastBall?.matchId === match.id ? lastBall.kind : 'ordinary'
  return (
    <article className={`match-row${live ? ' match-row--live' : ''}${lastBall?.matchId === match.id ? ` match-row--${eventKind}` : ''}`}>
      <div className="match-row__main">
        <div className="match-row__meta">
          <span className={`source-tag source-tag--${match.source.toLowerCase()}`}>{sourceLabel(match.source)}</span>
          <span>{match.format}</span>
          {live && <span className="live-label"><i className="live-label__dot" aria-hidden="true" /> Live</span>}
          {match.status === 'ABANDONED' && <span className="abandoned-label">Abandoned</span>}
        </div>
        <MatchScore match={match} highlighted={lastBall?.matchId === match.id} />
        <p className="match-row__context">
          {match.status === 'SCHEDULED'
            ? match.scheduledStartAt ? `Starts ${new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(match.scheduledStartAt))}` : 'Start time not announced'
            : match.status === 'COMPLETED' ? match.resultSummary ?? 'Match completed'
              : match.status === 'ABANDONED' ? match.resultSummary ?? 'No result'
                : match.resultSummary ?? `${match.teamA.name} v ${match.teamB.name}`}
        </p>
        <p className="match-row__venue"><TeamLabel team={match.teamA} /><span aria-hidden="true"> v </span><TeamLabel team={match.teamB} /><span aria-hidden="true"> · </span>{match.venue}</p>
      </div>
      <Link className="match-row__action" to={`/matches/${encodeURIComponent(match.id)}`} aria-label={`Open ${match.teamA.name} versus ${match.teamB.name} match centre`}>Match centre <span aria-hidden="true">→</span></Link>
    </article>
  )
}

function MatchSection({ title, matches, lastBall }: { title: string; matches: MatchListItem[]; lastBall: ReturnType<typeof useLiveScores>['lastBall'] }) {
  if (!matches.length) return null
  return <section className="match-section" aria-labelledby={`section-${title.toLowerCase().replaceAll(' ', '-')}`}>
    <div className="section-heading"><h2 id={`section-${title.toLowerCase().replaceAll(' ', '-')}`}>{title}</h2><span>{matches.length.toString().padStart(2, '0')}</span></div>
    <div className="match-list">{matches.map((match) => <MatchRow key={match.id} match={match} lastBall={lastBall} />)}</div>
  </section>
}

export function LiveScoresPage() {
  const { matches, loading, error, online, socketStatus, lastBall, refresh } = useLiveScores()
  const groups = useMemo(() => groupMatches(matches), [matches])
  return (
    <div className="live-home">
      <header className="live-home__heading">
        <div><p className="eyebrow">Krikbuzz Live · Match centre</p><h1>Live scores<span aria-hidden="true">.</span></h1></div>
        <div className={`connection-state connection-state--${online ? socketStatus : 'offline'}`} role="status"><i aria-hidden="true" />{!online ? 'You’re offline' : socketStatus === 'connected' ? 'Live updates on' : socketStatus === 'connecting' ? 'Connecting to live updates' : 'Live updates reconnecting'}</div>
      </header>
      {!online && <OfflineState />}
      {loading && matches.length === 0 && <LoadingState title="Loading matches" description="Fetching the latest match list." />}
      {error && matches.length === 0 && <ErrorState title="Scores are unavailable" description={error} onRetry={() => void refresh()} />}
      {!loading && !error && groups.live.length + groups.upcoming.length + groups.recent.length === 0 && <EmptyState title="No matches listed" description="There are no live, scheduled or recently completed matches in the match centre yet." />}
      {matches.length > 0 && <>
        <MatchSection title="Live now" matches={groups.live} lastBall={lastBall} />
        <MatchSection title="Upcoming" matches={groups.upcoming} lastBall={lastBall} />
        <MatchSection title="Recent results" matches={groups.recent} lastBall={lastBall} />
      </>}
    </div>
  )
}
