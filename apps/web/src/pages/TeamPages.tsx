import { useCallback, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { DiscoveryHeading, EmptyResult, MatchLedger, Pagination, ResourceFeedback, SearchControls, TeamIdentity } from '../components/discovery/DiscoveryShared'
import { useRemoteResource } from '../hooks/useRemoteResource'
import { getTeamDetail, getTeams } from '../lib/discovery-api'
import type { TeamKind } from '../lib/api'

const PAGE_SIZE = 24
const kinds: Array<TeamKind | ''> = ['', 'NATIONAL', 'FRANCHISE', 'DOMESTIC']
function kindLabel(kind: TeamKind | null) { return kind ? kind[0] + kind.slice(1).toLowerCase() : 'Team type not classified' }

export function TeamDirectoryPage() {
  const [draft, setDraft] = useState(''); const [query, setQuery] = useState(''); const [countryId, setCountryId] = useState(''); const [kind, setKind] = useState<TeamKind | ''>(''); const [page, setPage] = useState(1)
  const key = `${query}|${countryId}|${kind}|${page}`
  const load = useCallback(() => getTeams({ q: query || undefined, countryId: countryId || undefined, kind: kind || undefined, page, pageSize: PAGE_SIZE }), [query, countryId, kind, page])
  const { value, loading, error, retry } = useRemoteResource(load, key)
  return <div className="discovery-page">
    <DiscoveryHeading kicker="Cricket directory" title="Teams" description="Browse recorded national, franchise and domestic teams without guessing their identity." />
    <SearchControls query={draft} setQuery={setDraft} onSubmit={() => { setQuery(draft.trim()); setPage(1) }} label="Search teams">
      <label className="discovery-select"><span>Country</span><select value={countryId} onChange={(event) => { setCountryId(event.target.value); setPage(1) }}><option value="">All countries</option>{value?.countries.map((country) => <option key={country.id} value={country.id}>{country.name}</option>)}</select></label>
      <label className="discovery-select"><span>Team type</span><select value={kind} onChange={(event) => { setKind(event.target.value as TeamKind | ''); setPage(1) }}>{kinds.map((item) => <option key={item || 'all'} value={item}>{item ? kindLabel(item) : 'All types'}</option>)}</select></label>
    </SearchControls>
    <ResourceFeedback loading={loading && !value} error={error} retry={retry} />
    {value && (value.items.length ? <>
      <ol className="team-directory">{value.items.map((team) => <li key={team.id}><Link to={`/teams/${encodeURIComponent(team.id)}`} className="team-directory-entry"><span className="team-directory-entry__identity"><TeamIdentity team={team} /><small>{team.shortName}</small></span><span>{kindLabel(team.kind)}</span><span>{team.country?.name ?? 'Country not recorded'}</span></Link></li>)}</ol>
      <Pagination page={value.page} totalPages={value.totalPages} onPage={setPage} />
    </> : <EmptyResult title="No teams found" description="No persisted team matches these filters." />)}
  </div>
}

export function TeamDetailPage() {
  const { id = '' } = useParams()
  const load = useCallback(() => getTeamDetail(id), [id])
  const { value, loading, error, retry } = useRemoteResource(load, id)
  const team = value?.team
  return <div className="discovery-page">
    <Link className="back-link" to="/teams">← Teams</Link>
    <ResourceFeedback loading={loading && !value} error={error} retry={retry} />
    {team && <>
      <DiscoveryHeading kicker={kindLabel(team.kind)} title={team.name} description={[team.shortName, team.country?.name].filter(Boolean).join(' · ') || 'Team profile'} />
      <section className="discovery-section"><h2>Squad records</h2>{team.players.length ? <ul className="player-name-list">{team.players.map((player) => <li key={player.id}><Link to={`/players/${encodeURIComponent(player.id)}`}><strong>{player.displayName || player.fullName}</strong><span>{player.role.replaceAll('_', ' ').toLowerCase()}</span></Link></li>)}</ul> : <EmptyResult title="No players recorded" description="Player profiles appear when they are explicitly associated with this team." />}</section>
      <section className="discovery-section"><h2>Series participation</h2>{team.series.length ? <ul className="simple-link-list">{team.series.map((series) => <li key={series.id}><Link to={`/series/${encodeURIComponent(series.id)}`}>{series.name}{series.season ? ` · ${series.season}` : ''}</Link></li>)}</ul> : <EmptyResult title="No series participation recorded" description="Series links come from persisted matches associated with this team." />}</section>
      <section className="discovery-section"><h2>Recent fixtures & results</h2><MatchLedger matches={team.matches} /></section>
    </>}
  </div>
}
