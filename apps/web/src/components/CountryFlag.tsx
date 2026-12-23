import { AU, GB_ENG, IN, ZA } from 'country-flag-icons/react/3x2'
import type { TeamSummary } from '../lib/api'
import { countryMetadataForTeam } from '../lib/country-metadata'

const flags = { IN, AU, 'GB-ENG': GB_ENG, ZA } as const

export function CountryFlag({ team }: { team: Pick<TeamSummary, 'kind' | 'country'> }) {
  const metadata = countryMetadataForTeam(team)
  if (!metadata) return null
  const Flag = flags[metadata.flagCode]
  return <span className="country-flag" aria-hidden="true"><Flag /></span>
}
