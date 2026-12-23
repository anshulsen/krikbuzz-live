import { useCallback, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { DiscoveryHeading, EmptyResult, Pagination, ResourceFeedback, SearchControls } from '../components/discovery/DiscoveryShared'
import { useRemoteResource } from '../hooks/useRemoteResource'
import { getPlayerDetail, getPlayers } from '../lib/discovery-api'
import type { PlayerSummary } from '../lib/discovery-api'

const PAGE_SIZE = 24
const roles: Array<PlayerSummary['role'] | ''> = ['', 'BATTER', 'WICKET_KEEPER', 'ALL_ROUNDER', 'BOWLER']
function roleLabel(role: PlayerSummary['role']) { return role.replaceAll('_', ' ').toLowerCase().replace(/^\w/, (letter) => letter.toUpperCase()) }

export function PlayerDirectoryPage() {
  const [draft, setDraft] = useState(''); const [query, setQuery] = useState(''); const [teamId, setTeamId] = useState(''); const [countryId, setCountryId] = useState(''); const [role, setRole] = useState<PlayerSummary['role'] | ''>(''); const [page, setPage] = useState(1)
  const key = `${query}|${teamId}|${countryId}|${role}|${page}`
  const load = useCallback(() => getPlayers({ q: query || undefined, teamId: teamId || undefined, countryId: countryId || undefined, role: role || undefined, page, pageSize: PAGE_SIZE }), [query, teamId, countryId, role, page])
  const { value, loading, error, retry } = useRemoteResource(load, key)
  return <div className="discovery-page">
    <DiscoveryHeading kicker="Cricket directory" title="Players" description="Find players from the profiles and team associations currently recorded in Krikbuzz." />
    <SearchControls query={draft} setQuery={setDraft} onSubmit={() => { setQuery(draft.trim()); setPage(1) }} label="Search players">
      <label className="discovery-select"><span>Team</span><select value={teamId} onChange={(event) => { setTeamId(event.target.value); setPage(1) }}><option value="">All teams</option>{value?.teams.map((team) => <option key={team.id} value={team.id}>{team.name}</option>)}</select></label>
      <label className="discovery-select"><span>Country</span><select value={countryId} onChange={(event) => { setCountryId(event.target.value); setPage(1) }}><option value="">All countries</option>{value?.countries.map((country) => <option key={country.id} value={country.id}>{country.name}</option>)}</select></label>
      <label className="discovery-select"><span>Role</span><select value={role} onChange={(event) => { setRole(event.target.value as PlayerSummary['role'] | ''); setPage(1) }}>{roles.map((item) => <option key={item || 'all'} value={item}>{item ? roleLabel(item) : 'All roles'}</option>)}</select></label>
    </SearchControls>
    <ResourceFeedback loading={loading && !value} error={error} retry={retry} />
    {value && (value.items.length ? <>
      <ol className="player-directory">{value.items.map((player) => <li key={player.id}><Link to={`/players/${encodeURIComponent(player.id)}`}><span><strong>{player.displayName || player.fullName}</strong><small>{player.fullName}</small></span><span>{roleLabel(player.role)}</span><span>{player.team?.name ?? 'Team not recorded'}</span></Link></li>)}</ol>
      <Pagination page={value.page} totalPages={value.totalPages} onPage={setPage} />
    </> : <EmptyResult title="No players found" description="No persisted player profile matches these filters." />)}
  </div>
}

export function PlayerDetailPage() {
  const { id = '' } = useParams()
  const load = useCallback(() => getPlayerDetail(id), [id])
  const { value, loading, error, retry } = useRemoteResource(load, id)
  const player = value?.player
  return <div className="discovery-page">
    <Link className="back-link" to="/players">← Players</Link>
    <ResourceFeedback loading={loading && !value} error={error} retry={retry} />
    {player && <>
      <DiscoveryHeading kicker={roleLabel(player.role)} title={player.displayName || player.fullName} description={player.displayName && player.displayName !== player.fullName ? player.fullName : 'Player profile'} />
      <dl className="player-profile-facts"><div><dt>Role</dt><dd>{roleLabel(player.role)}</dd></div><div><dt>Team</dt><dd>{player.team ? <Link to={`/teams/${encodeURIComponent(player.team.id)}`}>{player.team.name}</Link> : 'Not recorded'}</dd></div><div><dt>Country</dt><dd>{player.country?.name ?? 'Not recorded'}</dd></div><div><dt>Batting style</dt><dd>Not available in current player records</dd></div><div><dt>Bowling style</dt><dd>Not available in current player records</dd></div></dl>
      <p className="scorecard-note">Career statistics, biography and photographs are not present in the current database and are not shown.</p>
    </>}
  </div>
}
