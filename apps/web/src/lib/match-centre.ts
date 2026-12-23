import type { BallRecord } from './api'

export function mergeBallHistory(current: BallRecord[], incoming: BallRecord[]) {
  const bySequence = new Map(current.map((ball) => [ball.seq, ball]))
  for (const ball of incoming) bySequence.set(ball.seq, ball)
  return [...bySequence.values()].sort((left, right) => left.seq - right.seq)
}

export function resolveCurrentDeliveries(events: BallRecord[]) {
  const byId = new Map(events.map((event) => [event.id, event]))
  const childByParentId = new Map<string, BallRecord>()
  for (const event of events) if (event.correctionOfId) childByParentId.set(event.correctionOfId, event)
  return events.filter((event) => !event.correctionOfId).flatMap((root) => {
    let leaf = root
    while (childByParentId.has(leaf.id)) leaf = childByParentId.get(leaf.id)!
    if (leaf.isVoided || (leaf.correctionOfId && !byId.has(leaf.correctionOfId))) return []
    return [leaf]
  })
}

export function nextBallHasGap(lastSequence: number, incomingSequence: number) {
  return incomingSequence > lastSequence + 1
}

export function commentarySourceLabel(source: string) {
  return source === 'GEMINI' ? 'AI commentary' : 'Local score note'
}
