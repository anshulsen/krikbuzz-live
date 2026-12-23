import type {
  ExtrasBreakdown,
  InningsProjection,
  InningsRules,
  PersistedDelivery,
} from "./types.js";
import { DeliveryValidationError, validateDelivery } from "./validation.js";

type EffectiveDelivery = { event: PersistedDelivery; orderSeq: number };

function resolveDeliveryHistory(events: readonly PersistedDelivery[]): EffectiveDelivery[] {
  const byId = new Map<string, PersistedDelivery>();
  const bySeq = new Set<number>();
  const childByParentId = new Map<string, PersistedDelivery>();
  let matchId: string | undefined;
  let inningsId: string | undefined;

  for (const event of events) {
    validateDelivery(event);
    if (!event.id.trim()) throw new DeliveryValidationError("Every persisted delivery requires an id");
    if (!Number.isInteger(event.seq) || event.seq < 1) throw new DeliveryValidationError("seq must be a positive integer");
    if (byId.has(event.id)) throw new DeliveryValidationError(`Duplicate delivery id: ${event.id}`, "DUPLICATE_DELIVERY_ID");
    if (bySeq.has(event.seq)) throw new DeliveryValidationError(`Duplicate sequence number: ${event.seq}`, "DUPLICATE_SEQUENCE");
    if (matchId && event.matchId !== matchId) throw new DeliveryValidationError("An innings projection cannot contain multiple matches");
    if (inningsId && event.inningsId !== inningsId) throw new DeliveryValidationError("An innings projection cannot contain multiple innings");
    matchId = event.matchId;
    inningsId = event.inningsId;
    byId.set(event.id, event);
    bySeq.add(event.seq);
  }

  for (const event of events) {
    if (!event.correctionOfId) continue;
    const parent = byId.get(event.correctionOfId);
    if (!parent) throw new DeliveryValidationError(`Correction target ${event.correctionOfId} is missing`, "MISSING_CORRECTION_TARGET");
    if (parent.matchId !== event.matchId || parent.inningsId !== event.inningsId) {
      throw new DeliveryValidationError("A correction must belong to the same match and innings as its target");
    }
    if (event.seq <= parent.seq) throw new DeliveryValidationError("A correction must have a later sequence than its target");
    if (childByParentId.has(parent.id)) throw new DeliveryValidationError("A delivery cannot have multiple direct corrections", "DUPLICATE_CORRECTION");
    childByParentId.set(parent.id, event);
  }

  const effective: EffectiveDelivery[] = [];
  for (const root of events) {
    if (root.correctionOfId) continue;
    let leaf = root;
    while (childByParentId.has(leaf.id)) leaf = childByParentId.get(leaf.id)!;
    if (!leaf.isVoided) effective.push({ event: leaf, orderSeq: root.seq });
  }
  return effective.sort((left, right) => left.orderSeq - right.orderSeq);
}

/** Returns the persisted history after applying corrections and voids, in original delivery order. */
export function effectiveDeliveryEvents(events: readonly PersistedDelivery[]) {
  return resolveDeliveryHistory(events).map(({ event }) => event);
}

function addExtra(extras: ExtrasBreakdown, event: PersistedDelivery) {
  switch (event.extraType) {
    case "WIDE": extras.wide += event.extraRuns; break;
    case "NO_BALL": extras.noBall += event.extraRuns; break;
    case "BYE": extras.bye += event.extraRuns; break;
    case "LEG_BYE": extras.legBye += event.extraRuns; break;
    case "PENALTY": extras.penalty += event.extraRuns; break;
    case null: break;
  }
  extras.total += event.extraRuns;
}

function completionReason(state: Pick<InningsProjection, "totalRuns" | "wickets" | "legalBalls">, rules: InningsRules) {
  if (rules.targetRuns !== null && state.totalRuns >= rules.targetRuns) return "TARGET_REACHED" as const;
  if (state.wickets >= 10) return "ALL_OUT" as const;
  if (rules.oversLimit !== null && state.legalBalls >= rules.oversLimit * 6) return "OVER_LIMIT" as const;
  return null;
}

export function calculateInnings(events: readonly PersistedDelivery[], rules: InningsRules): InningsProjection {
  if (rules.oversLimit !== null && (!Number.isInteger(rules.oversLimit) || rules.oversLimit < 1)) {
    throw new DeliveryValidationError("oversLimit must be a positive integer or null");
  }
  if (rules.targetRuns !== null && (!Number.isInteger(rules.targetRuns) || rules.targetRuns < 1)) {
    throw new DeliveryValidationError("targetRuns must be a positive integer or null");
  }

  const effectiveEvents = resolveDeliveryHistory(events);
  const extras: ExtrasBreakdown = { wide: 0, noBall: 0, bye: 0, legBye: 0, penalty: 0, total: 0 };
  let totalRuns = 0;
  let batterRuns = 0;
  const batterRunsByPlayer = new Map<string, number>();
  let wickets = 0;
  let legalBalls = 0;
  let freeHitInEffect = false;
  const dismissedPlayerIds: string[] = [];
  let reason: InningsProjection["completionReason"] = null;

  for (const { event } of effectiveEvents) {
    if (reason) break;
    validateDelivery(event, { freeHit: (rules.freeHitAfterNoBall ?? true) && freeHitInEffect });
    totalRuns += event.totalRuns;
    batterRuns += event.batterRuns;
    if (event.batterId) batterRunsByPlayer.set(event.batterId, (batterRunsByPlayer.get(event.batterId) ?? 0) + event.batterRuns);
    addExtra(extras, event);
    if (event.wicketType !== null) {
      wickets += 1;
      if (event.dismissedPlayerId) dismissedPlayerIds.push(event.dismissedPlayerId);
    }
    if (event.legalDelivery) legalBalls += 1;
    if (rules.freeHitAfterNoBall ?? true) {
      if (event.extraType === "NO_BALL") freeHitInEffect = true;
      else if (event.legalDelivery) freeHitInEffect = false;
    }
    reason = completionReason({ totalRuns, wickets, legalBalls }, rules);
  }

  const completedOvers = Math.floor(legalBalls / 6);
  const ballsInCurrentOver = legalBalls % 6;
  return {
    status: reason ? "COMPLETED" : effectiveEvents.length === 0 ? "NOT_STARTED" : "IN_PROGRESS",
    completionReason: reason,
    totalRuns,
    batterRuns,
    batterRunsByPlayer: Object.fromEntries(batterRunsByPlayer),
    extras,
    wickets,
    dismissedPlayerIds,
    legalBalls,
    completedOvers,
    ballsInCurrentOver,
    overs: `${completedOvers}.${ballsInCurrentOver}`,
    runRate: legalBalls === 0 ? null : (totalRuns * 6) / legalBalls,
    targetRuns: rules.targetRuns,
    runsRequired: rules.targetRuns === null ? null : Math.max(0, rules.targetRuns - totalRuns),
  };
}

/** Projects one zero-based over from correction-resolved persisted history. */
export function calculateOver(events: readonly PersistedDelivery[], overIndex: number): InningsProjection {
  if (!Number.isInteger(overIndex) || overIndex < 0) throw new DeliveryValidationError("overIndex must be a non-negative integer");
  const effective = resolveDeliveryHistory(events)
    .filter(({ event }) => event.overIndex === overIndex)
    .map(({ event, orderSeq }) => ({ ...event, seq: orderSeq, correctionOfId: null }));
  return calculateInnings(effective, { oversLimit: null, targetRuns: null });
}
