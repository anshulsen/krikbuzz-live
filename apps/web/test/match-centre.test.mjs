import assert from 'node:assert/strict'
import { describe, it } from 'node:test'
import { commentarySourceLabel, mergeBallHistory, nextBallHasGap, resolveCurrentDeliveries } from '../src/lib/match-centre.ts'

const ball = (seq, extra = {}) => ({ id: `ball-${seq}`, matchId: 'match-a', inningsId: 'innings-a', seq, totalRuns: 0, batterRuns: 0, extraType: null, wicketType: null, legalDelivery: true, ...extra })

describe('match centre persisted ball ordering', () => {
  it('ignores duplicate sequences and keeps deliveries in sequence order', () => {
    const merged = mergeBallHistory([ball(1), ball(3)], [ball(3, { totalRuns: 4 }), ball(2)])
    assert.deepEqual(merged.map((item) => item.seq), [1, 2, 3])
    assert.equal(merged.at(-1).totalRuns, 4)
  })

  it('detects missing sequence ranges for persisted replay', () => {
    assert.equal(nextBallHasGap(8, 9), false)
    assert.equal(nextBallHasGap(8, 11), true)
  })

  it('replaces corrected events and hides voided deliveries in the current feed', () => {
    const events = [ball(1), ball(2, { correctionOfId: 'ball-1', totalRuns: 4 }), ball(3, { isVoided: true, correctionOfId: 'ball-2' })]
    assert.deepEqual(resolveCurrentDeliveries(events).map((item) => item.seq), [])
    assert.deepEqual(resolveCurrentDeliveries([ball(1), ball(2, { correctionOfId: 'ball-1', totalRuns: 4 })]).map((item) => item.totalRuns), [4])
  })

  it('labels provider commentary separately from grounded local fallback notes', () => {
    assert.equal(commentarySourceLabel('GEMINI'), 'AI commentary')
    assert.equal(commentarySourceLabel('LOCAL_FALLBACK'), 'Local score note')
  })
})
