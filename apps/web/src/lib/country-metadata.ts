import type { TeamSummary } from './api'

export type CountryMetadata = {
  code: 'IND' | 'AUS' | 'ENG' | 'RSA'
  name: string
  isoCode: 'IN' | 'AU' | 'GB-ENG' | 'ZA'
  flagCode: 'IN' | 'AU' | 'GB-ENG' | 'ZA'
}

const metadataByCode: Record<CountryMetadata['code'], CountryMetadata> = {
  IND: { code: 'IND', name: 'India', isoCode: 'IN', flagCode: 'IN' },
  AUS: { code: 'AUS', name: 'Australia', isoCode: 'AU', flagCode: 'AU' },
  ENG: { code: 'ENG', name: 'England', isoCode: 'GB-ENG', flagCode: 'GB-ENG' },
  RSA: { code: 'RSA', name: 'South Africa', isoCode: 'ZA', flagCode: 'ZA' },
}

export function getCountryMetadata(code: string): CountryMetadata | undefined {
  const key = code.trim().toUpperCase() as CountryMetadata['code']
  return Object.hasOwn(metadataByCode, key) ? metadataByCode[key] : undefined
}

export function countryMetadataForTeam(team: Pick<TeamSummary, 'kind' | 'country'>): CountryMetadata | undefined {
  if (team.kind !== 'NATIONAL' || !team.country) return undefined
  return getCountryMetadata(team.country.code)
}
