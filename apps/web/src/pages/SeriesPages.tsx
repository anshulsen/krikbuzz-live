import { useCallback, useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { EmptyResult, DiscoveryHeading, MatchLedger, Pagination, ResourceFeedback, SearchControls, TeamIdentity } from '../components/discovery/DiscoveryShared'
import { useRemoteResource } from '../hooks/useRemoteResource'
import { getSeries, getSeriesDetail } from '../lib/discovery-api'
import type { MatchFormat } from '../lib/api'

const PAGE_SIZE = 20
const formats: MatchFormat[] = ['T20', 'ODI', 'TEST']
function dateRange(start: string | null, end: string | null) {
  if (!start && !end) return 'Dates not announced'
  const date = (value: string) => new Intl.DateTimeFormat(undefined, { dateStyle: 'medium' }).format(new Date(value))
  if (start && end) return `${date(start)} – ${date(end)}`
  return start ? `From ${date(start)}` : `Until ${date(end!)}`
}

export function SeriesDirectoryPage() {
  const [draft, setDraft] = useState(''); const [query, setQuery] = useState(''); const [format, setFormat] = useState<MatchFormat | ''>(''); const [page, setPage] = useState(1)
  const key = `${query}|${format}|${page}`
  const load = useCallback(() => getSeries({ q: query || undefined, format: format || undefined, page, pageSize: PAGE_SIZE }), [query, format, page])
  const { value, loading, error, retry } = useRemoteResource(load, key)
  return <div className="discovery-page">
    <DiscoveryHeading kicker="Fixtures & results" title="Series" description="Follow competitions through their persisted schedules and match results." />
    <SearchControls query={draft} setQuery={setDraft} onSubmit={() => { setQuery(draft.trim()); setPage(1) }} label="Search series">
      <label className="discovery-select"><span>Format</span><select value={format} onChange={(event) => { setFormat(event.target.value as MatchFormat | ''); setPage(1) }}><option value="">All formats</option>{formats.map((item) => <option key={item} value={item}>{item}</option>)}</select></label>
    </SearchControls>
    <ResourceFeedback loading={loading && !value} error={error} retry={retry} />
    {value && (value.items.length ? <>
      <ol className="series-ledger">{value.items.map((series) => <li key={series.id}><Link to={`/series/${encodeURIComponent(series.id)}`} className="series-entry">
        <span className="series-entry__main"><strong>{series.name}</strong><small>{series.season ?? 'Season not recorded'} · {series.country?.name ?? 'Location not recorded'}</small></span>
        <span className="series-entry__formats">{series.formats.length ? series.formats.join(' / ') : 'Format not recorded'}</span>
        <span className="series-entry__dates">{dateRange(series.startsAt, series.endsAt)}</span>
        <span className="series-entry__count">{series.matchCount} {series.matchCount === 1 ? 'match' : 'matches'}</span>
      </Link></li>)}</ol>
      <Pagination page={value.page} totalPages={value.totalPages} onPage={setPage} />
    </> : <EmptyResult title="No series found" description="No persisted series match this search and format." />)}
  </div>
}

export function SeriesDetailPage() {
  const { id = '' } = useParams(); const [page, setPage] = useState(1)
  const key = `${id}|${page}`
  const load = useCallback(() => getSeriesDetail(id, page, PAGE_SIZE), [id, page])
  const { value, loading, error, retry } = useRemoteResource(load, key)
  return <div className="discovery-page">
    <Link className="back-link" to="/series">← Series</Link>
    <ResourceFeedback loading={loading && !value} error={error} retry={retry} />
    {value && <>
      <DiscoveryHeading kicker={value.series.season ?? 'Series centre'} title={value.series.name} description={dateRange(value.series.startsAt, value.series.endsAt)} />
      <div className="series-detail-meta"><span>{value.series.formats.length ? value.series.formats.join(' / ') : 'Format not recorded'}</span><span>{value.series.country?.name ?? 'Location not recorded'}</span><span>{value.pagination.total} recorded matches</span></div>
      <section className="discovery-section"><h2>Participating teams</h2>{value.series.participatingTeams.length ? <ul className="team-name-list">{value.series.participatingTeams.map((team) => <li key={team.id}><Link to={`/teams/${encodeURIComponent(team.id)}`}><TeamIdentity team={team} /></Link></li>)}</ul> : <EmptyResult title="No teams recorded" description="Teams appear here when fixtures are associated with this series." />}</section>
      <section className="discovery-section"><h2>Fixtures & results</h2><MatchLedger matches={value.matches} /><Pagination page={value.pagination.page} totalPages={value.pagination.totalPages} onPage={setPage} /></section>
    </>}
  </div>
}
