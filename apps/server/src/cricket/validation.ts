import { EXTRA_TYPES, WICKET_TYPES, type DeliveryCommand } from "./types.js";

export class DeliveryValidationError extends Error {
  constructor(message: string, readonly code = "INVALID_DELIVERY") {
    super(message);
    this.name = "DeliveryValidationError";
  }
}

export class UnsupportedDeliveryError extends DeliveryValidationError {
  constructor(message: string) {
    super(message, "UNSUPPORTED_DELIVERY_COMBINATION");
    this.name = "UnsupportedDeliveryError";
  }
}

const noBallDismissals = new Set(["RUN_OUT", "HIT_BALL_TWICE", "OBSTRUCTING_FIELD"]);
const wideDismissals = new Set(["RUN_OUT", "STUMPED", "HIT_WICKET", "OBSTRUCTING_FIELD"]);
const strikerDismissals = new Set(["BOWLED", "CAUGHT", "LBW", "STUMPED", "HIT_WICKET", "HIT_BALL_TWICE"]);

function ensureInteger(name: string, value: number, minimum = 0) {
  if (!Number.isInteger(value) || value < minimum) {
    throw new DeliveryValidationError(`${name} must be an integer greater than or equal to ${minimum}`);
  }
}

function ensureId(name: string, value: string) {
  if (typeof value !== "string" || value.trim().length === 0) {
    throw new DeliveryValidationError(`${name} is required`);
  }
}

export function validateDelivery(input: DeliveryCommand, context: { freeHit?: boolean } = {}): DeliveryCommand {
  ensureId("matchId", input.matchId);
  ensureId("inningsId", input.inningsId);
  ensureInteger("overIndex", input.overIndex);
  ensureInteger("deliveryIndex", input.deliveryIndex, 1);
  ensureInteger("batterRuns", input.batterRuns);
  ensureInteger("extraRuns", input.extraRuns);
  ensureInteger("totalRuns", input.totalRuns);

  if (input.extraType !== null && !EXTRA_TYPES.includes(input.extraType)) {
    throw new DeliveryValidationError("Unknown extra type");
  }
  if (input.wicketType !== null && !WICKET_TYPES.includes(input.wicketType)) {
    throw new DeliveryValidationError("Unknown wicket type");
  }
  if (typeof input.legalDelivery !== "boolean") {
    throw new DeliveryValidationError("legalDelivery must be a boolean");
  }
  if (typeof input.isVoided !== "boolean") {
    throw new DeliveryValidationError("isVoided must be a boolean");
  }
  if (input.batterId && input.nonStrikerId && input.batterId === input.nonStrikerId) {
    throw new DeliveryValidationError("The striker and non-striker must be different players");
  }
  if ((input.sourceProvider == null) !== (input.sourceEventId == null)) {
    throw new DeliveryValidationError("sourceProvider and sourceEventId must be supplied together");
  }
  if ((input.sourceProvider != null && !input.sourceProvider.trim()) || (input.sourceEventId != null && !input.sourceEventId.trim())) {
    throw new DeliveryValidationError("Source identifiers cannot be empty");
  }
  if (input.correctionOfId !== null && !input.correctionOfId.trim()) {
    throw new DeliveryValidationError("correctionOfId cannot be empty");
  }

  if (input.isVoided) {
    if (!input.correctionOfId) throw new DeliveryValidationError("A voided event must supersede an earlier delivery");
    if (input.batterRuns !== 0 || input.extraRuns !== 0 || input.totalRuns !== 0 || input.wicketType !== null || input.legalDelivery) {
      throw new DeliveryValidationError("A voided correction must contain no score, wicket, or legal delivery");
    }
    return input;
  }

  if (input.totalRuns !== input.batterRuns + input.extraRuns) {
    throw new DeliveryValidationError("totalRuns must equal batterRuns plus extraRuns", "RUN_TOTAL_MISMATCH");
  }

  if (input.extraType === null && input.extraRuns !== 0) {
    throw new DeliveryValidationError("extraRuns requires an extraType");
  }
  if (input.extraType !== null && input.extraRuns === 0) {
    throw new DeliveryValidationError("An extra type must contribute at least one extra run");
  }

  if (input.extraType === "WIDE") {
    if (input.legalDelivery) throw new DeliveryValidationError("A wide is not a legal delivery");
    if (input.extraRuns < 1) throw new DeliveryValidationError("A wide must include its penalty run");
    if (input.batterRuns !== 0) throw new DeliveryValidationError("Runs from a wide cannot be batter runs");
  }

  if (input.extraType === "NO_BALL") {
    if (input.legalDelivery) throw new DeliveryValidationError("A no-ball is not a legal delivery");
    if (input.extraRuns < 1) throw new DeliveryValidationError("A no-ball must include its penalty run");
    // The schema stores one primary extra type and cannot tell no-ball penalty from bye/leg-bye runs.
    if (input.extraRuns > 1) {
      throw new UnsupportedDeliveryError("No-ball plus additional extras cannot be broken down by the current Ball schema");
    }
  }

  if (input.extraType === "BYE" || input.extraType === "LEG_BYE") {
    if (!input.legalDelivery) throw new DeliveryValidationError("Byes and leg-byes are legal unless a no-ball is also called");
    if (input.batterRuns !== 0) throw new DeliveryValidationError("Byes and leg-byes cannot be batter runs");
  }
  if (input.extraType === "PENALTY" && input.batterRuns !== 0) {
    throw new DeliveryValidationError("Penalty extras cannot be batter runs");
  }
  if (input.extraType === null && !input.legalDelivery) {
    throw new DeliveryValidationError("An illegal delivery must be recorded as a wide, no-ball, or penalty event");
  }

  if (input.wicketType === "RUN_OUT") {
    if (!input.dismissedPlayerId) throw new DeliveryValidationError("A run-out must identify the dismissed batter");
    const participants = [input.batterId, input.nonStrikerId].filter((id): id is string => id !== null);
    if (participants.length > 0 && !participants.includes(input.dismissedPlayerId)) {
      throw new DeliveryValidationError("A run-out dismissal must identify the striker or non-striker");
    }
  }

  if (input.wicketType && strikerDismissals.has(input.wicketType) && input.dismissedPlayerId && input.batterId && input.dismissedPlayerId !== input.batterId) {
    throw new DeliveryValidationError("This dismissal type can only dismiss the striker");
  }

  if (input.wicketType === "TIMED_OUT" || input.wicketType === "RETIRED_OUT") {
    throw new UnsupportedDeliveryError("Timed-out and retired-out dismissals are not delivery events");
  }

  if (context.freeHit && input.wicketType && !noBallDismissals.has(input.wicketType)) {
    throw new DeliveryValidationError("Only no-ball dismissal types are valid on a free hit");
  }
  if (input.extraType === "NO_BALL" && input.wicketType && !noBallDismissals.has(input.wicketType)) {
    throw new DeliveryValidationError("This dismissal is not valid from a no-ball");
  }
  if (input.extraType === "WIDE" && input.wicketType && !(context.freeHit ? noBallDismissals : wideDismissals).has(input.wicketType)) {
    throw new DeliveryValidationError("This dismissal is not valid from a wide");
  }

  return input;
}
