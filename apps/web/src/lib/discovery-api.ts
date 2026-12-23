import { apiRequest, type MatchFormat, type MatchStatus, type TeamKind } from './api'

export type Page<T> = { items: T[]; total: number; page: number; pageSize: number; totalPages: number }
export type CountrySummary = { id: string; name: string; code: string }
export type TeamSummary = { id: string; name: string; shortName: string; kind: TeamKind | null; country: CountrySummary | null }
export type PlayerSummary = { id: string; fullName: string; displayName: string | null; role: 'BATTER' | 'WICKET_KEEPER' | 'ALL_ROUNDER' | 'BOWLER'; team: Pick<TeamSummary, 'id' | 'name' | 'shortName'> | null; country: CountrySummary | null }
export type MatchSummary = { id: string; source: 'OFFICIAL' | 'SIMULATED' | 'HISTORICAL'; format: MatchFormat; status: MatchStatus; scheduledStartAt: string | null; resultSummary: string | null; teamA: TeamSummary; teamB: TeamSummary; winnerTeam: TeamSummary | null; series: { id: string; name: string; season: string | null } | null }
export type SeriesSummary = { id: string; name: string; season: string | null; startsAt: string | null; endsAt: string | null; country: CountrySummary | null; formats: MatchFormat[]; matchCount: number }

export async function getSeries(params: { q?: string; format?: MatchFormat; page?: number; pageSize?: number }) {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== '') query.set(key, String(value))
  return apiRequest<Page<SeriesSummary>>(`/api/series?${query}`)
}
export async function getSeriesDetail(id: string, page = 1, pageSize = 20) {
  const query = new URLSearchParams({ matchPage: String(page), matchPageSize: String(pageSize) })
  return apiRequest<{ series: SeriesSummary & { country: CountrySummary | null; participatingTeams: TeamSummary[] }; matches: MatchSummary[]; pagination: Omit<Page<MatchSummary>, 'items'> }>(`/api/series/${encodeURIComponent(id)}?${query}`)
}
export async function getTeams(params: { q?: string; countryId?: string; kind?: TeamKind; page?: number; pageSize?: number }) {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== '') query.set(key, String(value))
  return apiRequest<Page<TeamSummary> & { countries: Array<Pick<CountrySummary, 'id' | 'name'>> }>(`/api/teams?${query}`)
}
export async function getTeamDetail(id: string) {
  return apiRequest<{ team: TeamSummary & { players: PlayerSummary[]; matches: MatchSummary[]; series: Array<{ id: string; name: string; season: string | null }> } }>(`/api/teams/${encodeURIComponent(id)}`)
}
export async function getPlayers(params: { q?: string; countryId?: string; teamId?: string; role?: PlayerSummary['role']; page?: number; pageSize?: number }) {
  const query = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== '') query.set(key, String(value))
  return apiRequest<Page<PlayerSummary> & { countries: Array<Pick<CountrySummary, 'id' | 'name'>>; teams: Array<Pick<TeamSummary, 'id' | 'name' | 'shortName'>> }>(`/api/players?${query}`)
}
export async function getPlayerDetail(id: string) {
  return apiRequest<{ player: PlayerSummary }>(`/api/players/${encodeURIComponent(id)}`)
}
