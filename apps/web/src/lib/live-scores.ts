import type { MatchListItem } from './api'

export type MatchGroups = {
  live: MatchListItem[]
  upcoming: MatchListItem[]
  recent: MatchListItem[]
}

export function groupMatches(matches: MatchListItem[]): MatchGroups {
  const upcoming = matches
    .filter((match) => match.status === 'SCHEDULED')
    .sort((a, b) => (a.scheduledStartAt ?? '').localeCompare(b.scheduledStartAt ?? ''))
  const live = matches
    .filter((match) => match.status === 'LIVE')
    .sort((a, b) => (a.scheduledStartAt ?? '').localeCompare(b.scheduledStartAt ?? ''))
  const recent = matches
    .filter((match) => match.status === 'COMPLETED' || match.status === 'ABANDONED')
    .sort((a, b) => (b.scheduledStartAt ?? '').localeCompare(a.scheduledStartAt ?? ''))
  return { live, upcoming, recent }
}

export function sequenceDecision(lastSequence: number, incomingSequence: number): 'duplicate' | 'next' | 'gap' {
  if (incomingSequence <= lastSequence) return 'duplicate'
  return incomingSequence === lastSequence + 1 ? 'next' : 'gap'
}

export function isAwaitingSimulatedCycle(matches: MatchListItem[]) {
  const simulated = matches.filter((match) => match.source === 'SIMULATED')
  return simulated.some((match) => match.status === 'COMPLETED') && !simulated.some((match) => match.status === 'LIVE')
}

export function mergeMatchRefresh(current: MatchListItem[], incoming: MatchListItem[]) {
  const currentById = new Map(current.map((match) => [match.id, match]))
  return incoming.map((match) => {
    const previous = currentById.get(match.id)
    if (!previous || previous.latestBallSeq <= match.latestBallSeq) return match
    return {
      ...match,
      status: previous.status,
      currentInningsNumber: previous.currentInningsNumber,
      innings: previous.innings,
      resultType: previous.resultType,
      winnerTeam: previous.winnerTeam,
      resultSummary: previous.resultSummary,
      result: previous.result,
      latestBallSeq: previous.latestBallSeq,
    }
  })
}

export function matchForLiveSequence(matches: MatchListItem[], matchId: string, sequence: number) {
  return matches.map((match) => match.id === matchId
    ? { ...match, latestBallSeq: Math.max(match.latestBallSeq, sequence) }
    : match)
}
