import test from 'node:test'
import assert from 'node:assert/strict'
import { groupMatches, sequenceDecision } from '../src/lib/live-scores.ts'
import { countryMetadataForTeam, getCountryMetadata } from '../src/lib/country-metadata.ts'

function match(id, status, scheduledStartAt = null) {
  return { id, status, scheduledStartAt }
}

test('groups persisted statuses and orders upcoming and recent matches by start date', () => {
  const groups = groupMatches([
    match('old', 'COMPLETED', '2026-01-01T00:00:00.000Z'),
    match('later', 'SCHEDULED', '2027-01-02T00:00:00.000Z'),
    match('live', 'LIVE'),
    match('soon', 'SCHEDULED', '2027-01-01T00:00:00.000Z'),
    match('abandoned', 'ABANDONED', '2026-06-01T00:00:00.000Z'),
  ])
  assert.deepEqual(groups.live.map(({ id }) => id), ['live'])
  assert.deepEqual(groups.upcoming.map(({ id }) => id), ['soon', 'later'])
  assert.deepEqual(groups.recent.map(({ id }) => id), ['abandoned', 'old'])
})

test('sequence handling ignores duplicate delivery and detects replay gaps', () => {
  assert.equal(sequenceDecision(14, 14), 'duplicate')
  assert.equal(sequenceDecision(14, 15), 'next')
  assert.equal(sequenceDecision(14, 17), 'gap')
})

test('maps catalogue country codes and national teams without flagging franchises', () => {
  assert.equal(getCountryMetadata('rsa')?.flagCode, 'ZA')
  assert.equal(getCountryMetadata('eng')?.flagCode, 'GB-ENG')
  assert.equal(getCountryMetadata('not-a-country'), undefined)
  assert.equal(countryMetadataForTeam({ kind: 'NATIONAL', country: { code: 'IND' } })?.flagCode, 'IN')
  assert.equal(countryMetadataForTeam({ kind: 'NATIONAL', country: { code: 'AUS' } })?.flagCode, 'AU')
  assert.equal(countryMetadataForTeam({ kind: 'FRANCHISE', country: { code: 'IND' } }), undefined)
  assert.equal(countryMetadataForTeam({ kind: null, country: { code: 'IND' } }), undefined)
})
