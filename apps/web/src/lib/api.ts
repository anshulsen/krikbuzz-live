import { buildApiUrl, buildMatchWebSocketUrl, resolveApiBaseUrl } from './api-config'

export type MatchSource = 'OFFICIAL' | 'SIMULATED' | 'HISTORICAL'
export type MatchFormat = 'T20' | 'ODI' | 'TEST'
export type MatchStatus = 'SCHEDULED' | 'LIVE' | 'COMPLETED' | 'ABANDONED'
export type TeamKind = 'NATIONAL' | 'FRANCHISE' | 'DOMESTIC'

export type TeamSummary = {
  id: string
  name: string
  shortName: string
  kind: TeamKind | null
  country: { id: string; name: string; code: string } | null
}

export type InningsScore = {
  status: 'NOT_STARTED' | 'IN_PROGRESS' | 'COMPLETED'
  completionReason: 'ALL_OUT' | 'OVER_LIMIT' | 'TARGET_REACHED' | null
  totalRuns: number
  batterRuns: number
  batterRunsByPlayer: Record<string, number>
  extras: { wide: number; noBall: number; bye: number; legBye: number; penalty: number; total: number }
  wickets: number
  dismissedPlayerIds: string[]
  legalBalls: number
  completedOvers: number
  ballsInCurrentOver: number
  overs: string
  runRate: number | null
  targetRuns: number | null
  runsRequired: number | null
}

export type MatchListItem = {
  id: string
  source: MatchSource
  format: MatchFormat
  status: MatchStatus
  teamA: TeamSummary
  teamB: TeamSummary
  venue: string
  scheduledStartAt: string | null
  currentInningsNumber: number | null
  latestBallSeq: number
  innings: Array<{
    inningsNumber: number
    battingTeam: TeamSummary
    bowlingTeam: TeamSummary
    score: InningsScore
  }>
  resultType: 'WIN' | 'TIE' | 'DRAW' | 'NO_RESULT' | null
  winnerTeam: TeamSummary | null
  resultSummary: string | null
  result: { resultType: 'WIN' | 'TIE'; winnerTeamId: string | null; margin: { type: 'RUNS' | 'WICKETS'; value: number } | null } | null
}

export type BallRecord = {
  id: string
  matchId: string
  seq: number
  inningsId: string
  overIndex?: number
  deliveryIndex?: number
  batterId?: string
  nonStrikerId?: string
  bowlerId?: string
  extraRuns?: number
  dismissedPlayerId?: string | null
  fielderId?: string | null
  correctionOfId?: string | null
  isVoided?: boolean
  createdAt?: string
  totalRuns: number
  batterRuns: number
  extraType: string | null
  wicketType: string | null
  legalDelivery: boolean
}

export type CommentaryRecord = {
  id: string
  ballId: string
  ballSeq: number
  text: string
  source: string
  createdAt: string
}

export type MatchSnapshot = {
  match: {
    id: string
    source: MatchSource
    format: MatchFormat
    status: MatchStatus
    teamA: TeamSummary
    teamB: TeamSummary
    venue: string
    currentInningsNumber: number | null
    resultType: MatchListItem['resultType']
    winnerTeamId: string | null
    resultSummary: string | null
    nextBallSeq: number
    nextCycleId: string | null
    nextCycleInningsId: string | null
    predictionOpportunity: {
      matchId: string
      inningsId: string
      inningsNumber: number
      over: number
      battingTeam: TeamSummary
    } | null
  }
  innings: Array<MatchListItem['innings'][number] & { id: string; scorecard: InningsScorecard }>
  result: MatchListItem['result']
}

export type InningsScorecard = {
  batting: Array<{ playerId: string; name: string | null; dismissal: string | null; runs: number; balls: number; fours: number; sixes: number; strikeRate: number | null }>
  bowling: Array<{ playerId: string; name: string | null; legalBalls: number; overs: string; maidens: number; runs: number; wickets: number; economy: number | null }>
  fallOfWickets: Array<{ wicket: number; playerId: string | null; playerName: string | null; score: number; overs: string }>
}

export class ApiError extends Error {
  readonly status: number
  readonly code?: string

  constructor(
    message: string,
    status: number,
    code?: string,
  ) {
    super(message)
    this.status = status
    this.code = code
    this.name = 'ApiError'
  }
}

const apiBaseUrl = resolveApiBaseUrl(import.meta.env.VITE_API_URL, import.meta.env.DEV)

export async function apiRequest<T>(path: string, init?: RequestInit): Promise<T> {
  let response: Response
  try {
    response = await fetch(buildApiUrl(apiBaseUrl, path), {
      ...init,
      headers: {
        Accept: 'application/json',
        ...init?.headers,
      },
    })
  } catch {
    throw new ApiError('The Krikbuzz service could not be reached.', 0, 'NETWORK_UNAVAILABLE')
  }

  if (!response.ok) {
    const payload = await response.json().catch(() => null) as { error?: { message?: string; code?: string } } | null
    throw new ApiError(
      payload?.error?.message ?? 'The request could not be completed.',
      response.status,
      payload?.error?.code,
    )
  }

  return response.json() as Promise<T>
}

export async function getMatches(): Promise<MatchListItem[]> {
  const payload = await apiRequest<{ matches: MatchListItem[] }>('/api/matches')
  return payload.matches
}

export async function getMatchSnapshot(matchId: string): Promise<MatchSnapshot> {
  return apiRequest<MatchSnapshot>(`/api/matches/${encodeURIComponent(matchId)}`)
}

export async function getBallsAfter(matchId: string, since: number): Promise<BallRecord[]> {
  const query = new URLSearchParams({ since: String(since) })
  const payload = await apiRequest<{ balls: BallRecord[] }>(`/api/matches/${encodeURIComponent(matchId)}/balls?${query}`)
  return payload.balls
}

export async function getCommentary(matchId: string, limit = 100): Promise<CommentaryRecord[]> {
  const query = new URLSearchParams({ limit: String(limit) })
  const payload = await apiRequest<{ commentaries: CommentaryRecord[] }>(`/api/matches/${encodeURIComponent(matchId)}/commentary?${query}`)
  return payload.commentaries
}

export function matchWebSocketUrl(matchId: string, since: number): string {
  return buildMatchWebSocketUrl(apiBaseUrl, matchId, since)
}

