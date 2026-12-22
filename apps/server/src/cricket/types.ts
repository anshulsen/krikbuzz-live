export const EXTRA_TYPES = ["WIDE", "NO_BALL", "BYE", "LEG_BYE", "PENALTY"] as const;
export type ExtraType = (typeof EXTRA_TYPES)[number];

export const WICKET_TYPES = [
  "BOWLED",
  "CAUGHT",
  "LBW",
  "STUMPED",
  "RUN_OUT",
  "HIT_WICKET",
  "OBSTRUCTING_FIELD",
  "HIT_BALL_TWICE",
  "RETIRED_OUT",
  "TIMED_OUT",
  "OTHER",
] as const;
export type WicketType = (typeof WICKET_TYPES)[number];

export type DeliveryCommand = {
  matchId: string;
  inningsId: string;
  overIndex: number;
  deliveryIndex: number;
  batterId: string | null;
  nonStrikerId: string | null;
  bowlerId: string | null;
  batterRuns: number;
  extraType: ExtraType | null;
  extraRuns: number;
  totalRuns: number;
  wicketType: WicketType | null;
  dismissedPlayerId: string | null;
  fielderId: string | null;
  legalDelivery: boolean;
  correctionOfId: string | null;
  isVoided: boolean;
  sourceProvider?: string | null;
  sourceEventId?: string | null;
};

export type PersistedDelivery = DeliveryCommand & {
  id: string;
  seq: number;
};

export type InningsStatus = "NOT_STARTED" | "IN_PROGRESS" | "COMPLETED";

export type ExtrasBreakdown = {
  wide: number;
  noBall: number;
  bye: number;
  legBye: number;
  penalty: number;
  total: number;
};

export type InningsProjection = {
  status: InningsStatus;
  completionReason: "ALL_OUT" | "OVER_LIMIT" | "TARGET_REACHED" | null;
  totalRuns: number;
  batterRuns: number;
  batterRunsByPlayer: Record<string, number>;
  extras: ExtrasBreakdown;
  wickets: number;
  dismissedPlayerIds: string[];
  legalBalls: number;
  completedOvers: number;
  ballsInCurrentOver: number;
  overs: string;
  runRate: number | null;
  targetRuns: number | null;
  runsRequired: number | null;
};

export type InningsRules = {
  oversLimit: number | null;
  targetRuns: number | null;
  /** True for formats whose playing conditions award a free hit after a no-ball. */
  freeHitAfterNoBall?: boolean;
};
