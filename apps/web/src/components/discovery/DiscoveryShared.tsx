import { Link } from 'react-router-dom'
import { CountryFlag } from '../CountryFlag'
import { EmptyState, ErrorState, LoadingState, OfflineState } from '../feedback/ResourceState'
import { resourceError } from '../../hooks/useRemoteResource'
import type { MatchSummary, TeamSummary } from '../../lib/discovery-api'

export function DiscoveryHeading({ kicker, title, description }: { kicker: string; title: string; description: string }) {
  return <header className="discovery-heading"><p className="eyebrow">{kicker}</p><h1>{title}</h1><p>{description}</p></header>
}

export function TeamIdentity({ team }: { team: TeamSummary }) {
  return <span className="team-label"><CountryFlag team={team} /><span>{team.name}</span></span>
}

export function ResourceFeedback({ loading, error, retry }: { loading: boolean; error: Error | null; retry: () => void }) {
  if (loading) return <LoadingState title="Loading cricket records" description="Reading the current Krikbuzz catalogue…" />
  if (!error) return null
  const state = resourceError(error)
  if (state === 'offline') return <OfflineState onRetry={retry} />
  return <ErrorState title={state === 'not-found' ? 'Record not found' : 'Could not load this information'} description={error.message} onRetry={retry} />
}

export function EmptyResult({ title, description }: { title: string; description: string }) { return <EmptyState title={title} description={description} /> }

export function SearchControls({ query, setQuery, onSubmit, children, label }: { query: string; setQuery: (value: string) => void; onSubmit: () => void; children?: React.ReactNode; label: string }) {
  return <form className="discovery-controls" role="search" onSubmit={(event) => { event.preventDefault(); onSubmit() }}>
    <label className="discovery-search"><span>{label}</span><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Search…" autoComplete="off" /></label>
    {children}<button type="submit">Search</button>
  </form>
}

export function Pagination({ page, totalPages, onPage }: { page: number; totalPages: number; onPage: (page: number) => void }) {
  if (totalPages < 2) return null
  return <nav className="directory-pagination" aria-label="Directory pages"><button type="button" disabled={page <= 1} onClick={() => onPage(page - 1)}>Previous</button><span>Page {page} of {totalPages}</span><button type="button" disabled={page >= totalPages} onClick={() => onPage(page + 1)}>Next</button></nav>
}

export function MatchLedger({ matches }: { matches: MatchSummary[] }) {
  if (!matches.length) return <EmptyResult title="No matches listed" description="No fixtures or results have been recorded for this selection." />
  return <ol className="discovery-match-ledger">{matches.map((match) => <li key={match.id}>
    <Link to={`/matches/${encodeURIComponent(match.id)}`} className="discovery-match-link">
      <span className="discovery-match-link__teams"><TeamIdentity team={match.teamA} /><b>v</b><TeamIdentity team={match.teamB} /></span>
      <span className="discovery-match-link__meta">{match.format} <i aria-hidden="true">·</i> {match.source.toLowerCase()} <i aria-hidden="true">·</i> {match.status.toLowerCase()}</span>
      <strong className="discovery-match-link__result">{match.resultSummary ?? (match.status === 'COMPLETED' ? `${match.winnerTeam?.name ?? 'Match'} result` : match.status === 'LIVE' ? 'Live now' : match.scheduledStartAt ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(match.scheduledStartAt)) : 'Schedule not announced')}</strong>
    </Link>
  </li>)}</ol>
}

