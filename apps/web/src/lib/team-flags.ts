import type { TeamSummary } from './api'

export type FlagCode = 'IN' | 'AU' | 'GB-ENG' | 'ZA'

const catalogueTeamCodes: Record<string, FlagCode> = {
  'team-ind': 'IN',
  'team-aus': 'AU',
  'team-eng': 'GB-ENG',
  'team-rsa': 'ZA',
}

const exactNationalTeamNames: Record<string, FlagCode> = {
  india: 'IN',
  australia: 'AU',
  england: 'GB-ENG',
  'south africa': 'ZA',
}

export function flagCodeForTeam(team: Pick<TeamSummary, 'id' | 'name'>): FlagCode | undefined {
  return catalogueTeamCodes[team.id] ?? exactNationalTeamNames[team.name.trim().toLowerCase()]
}
