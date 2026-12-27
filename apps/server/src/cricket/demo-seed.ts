import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "../generated/prisma/client.js";

type Role = "BATTER" | "WICKET_KEEPER" | "ALL_ROUNDER" | "BOWLER";
const countries = [
  { id: "country-ind", name: "India", code: "IND" },
  { id: "country-aus", name: "Australia", code: "AUS" },
  { id: "country-eng", name: "England", code: "ENG" },
  { id: "country-rsa", name: "South Africa", code: "RSA" },
] as const;
const teams = [
  { id: "team-ind", name: "India", shortName: "IND", countryCode: "IND", kind: "NATIONAL" },
  { id: "team-aus", name: "Australia", shortName: "AUS", countryCode: "AUS", kind: "NATIONAL" },
  { id: "team-eng", name: "England", shortName: "ENG", countryCode: "ENG", kind: "NATIONAL" },
  { id: "team-rsa", name: "South Africa", shortName: "SA", countryCode: "RSA", kind: "NATIONAL" },
] as const;
const squads: Record<string, Array<[string, Role]>> = {
  IND: [["Rohit Sharma","BATTER"],["Yashasvi Jaiswal","BATTER"],["Virat Kohli","BATTER"],["Suryakumar Yadav","BATTER"],["Hardik Pandya","ALL_ROUNDER"],["Rishabh Pant","WICKET_KEEPER"],["Ravindra Jadeja","ALL_ROUNDER"],["Axar Patel","ALL_ROUNDER"],["Jasprit Bumrah","BOWLER"],["Arshdeep Singh","BOWLER"],["Kuldeep Yadav","BOWLER"]],
  AUS: [["Travis Head","BATTER"],["David Warner","BATTER"],["Mitchell Marsh","ALL_ROUNDER"],["Glenn Maxwell","ALL_ROUNDER"],["Steve Smith","BATTER"],["Josh Inglis","WICKET_KEEPER"],["Marcus Stoinis","ALL_ROUNDER"],["Pat Cummins","BOWLER"],["Mitchell Starc","BOWLER"],["Adam Zampa","BOWLER"],["Josh Hazlewood","BOWLER"]],
  ENG: [["Jos Buttler","WICKET_KEEPER"],["Phil Salt","BATTER"],["Harry Brook","BATTER"],["Ben Duckett","BATTER"],["Liam Livingstone","ALL_ROUNDER"],["Moeen Ali","ALL_ROUNDER"],["Sam Curran","ALL_ROUNDER"],["Chris Woakes","ALL_ROUNDER"],["Jofra Archer","BOWLER"],["Adil Rashid","BOWLER"],["Mark Wood","BOWLER"]],
  RSA: [["Quinton de Kock","WICKET_KEEPER"],["Aiden Markram","ALL_ROUNDER"],["Reeza Hendricks","BATTER"],["Heinrich Klaasen","BATTER"],["David Miller","BATTER"],["Tristan Stubbs","BATTER"],["Marco Jansen","ALL_ROUNDER"],["Keshav Maharaj","BOWLER"],["Kagiso Rabada","BOWLER"],["Anrich Nortje","BOWLER"],["Tabraiz Shamsi","BOWLER"]],
};
export const DEMO_MATCH_ID = "krikbuzz-demo-t20";
export const DEMO_MATCH_ALIAS = "demo";
export const DEMO_CYCLE_ID_PREFIX = "krikbuzz-demo-c-";

function newDemoCycleId() {
  return `${DEMO_CYCLE_ID_PREFIX}${randomUUID().replaceAll("-", "").slice(0, 14)}`;
}

/** Idempotent, curated demo catalogue. Only deterministic seed IDs are updated. */
export async function seedCricketCatalogue(db: PrismaClient) {
  const countryIds = new Map<string, string>();
  for (const country of countries) {
    const saved = await db.country.upsert({ where: { code: country.code }, create: country, update: { name: country.name } });
    countryIds.set(country.code, saved.id);
  }
  const teamIds = new Map<string, string>();
  for (const team of teams) {
    const countryId = countryIds.get(team.countryCode)!;
    const existing = await db.team.findFirst({ where: { countryId, name: team.name }, select: { id: true } });
    const saved = existing
      ? await db.team.update({ where: { id: existing.id }, data: { shortName: team.shortName, kind: team.kind } })
      : await db.team.create({ data: { id: team.id, name: team.name, shortName: team.shortName, countryId, kind: team.kind } });
    teamIds.set(team.countryCode, saved.id);
  }
  for (const [code, players] of Object.entries(squads)) {
    const teamId = teamIds.get(code)!;
    const countryId = countryIds.get(code)!;
    for (let index = 0; index < players.length; index += 1) {
      const [fullName, role] = players[index]!;
      const id = `player-${code.toLowerCase()}-${String(index + 1).padStart(2, "0")}`;
      await db.player.upsert({
        where: { id },
        create: { id, fullName, displayName: fullName, role, teamId, countryId } as never,
        update: { fullName, displayName: fullName, role, teamId, countryId } as never,
      });
    }
  }
  return Object.fromEntries(teamIds);
}

export async function ensureDemoMatch(db: PrismaClient) {
  const teamIds = await seedCricketCatalogue(db);
  const validate = (saved: { source: string; format: string; teamAId: string; teamBId: string }) => {
    if (saved.source !== "SIMULATED" || saved.format !== "T20" || saved.teamAId !== teamIds.IND || saved.teamBId !== teamIds.AUS) {
      throw new Error("The reserved demo match ID belongs to a different match configuration");
    }
  };
  return db.$transaction(async (tx) => {
    // Serialize cycle selection/creation across processes. The lock returns PostgreSQL void,
    // so execute it as a command rather than asking Prisma to deserialize a result column.
    await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('krikbuzz-demo-t20-cycle'))`;
    const existing = await tx.match.findUnique({ where: { id: DEMO_MATCH_ID }, include: { innings: true } });
    if (existing) {
      validate(existing);
      if (existing.status !== "COMPLETED" && existing.status !== "ABANDONED") {
        await ensureScheduledCycle(tx, teamIds, existing.nextBallSeq);
        return { match: existing, created: false };
      }
    } else {
      const created = await createDemoCycle(tx, teamIds, DEMO_MATCH_ID, "LIVE", 1);
      await ensureScheduledCycle(tx, teamIds, created.nextBallSeq);
      return { match: created, created: true };
    }

    const activeCycle = await tx.match.findFirst({
      where: {
        id: { startsWith: DEMO_CYCLE_ID_PREFIX }, source: "SIMULATED", format: "T20",
        status: "LIVE", teamAId: teamIds.IND, teamBId: teamIds.AUS,
      },
      include: { innings: true },
      orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    });
    if (activeCycle) {
      await ensureScheduledCycle(tx, teamIds, activeCycle.nextBallSeq);
      return { match: activeCycle, created: false };
    }

    const cycleHistory = await tx.match.findMany({
      where: { id: { startsWith: DEMO_CYCLE_ID_PREFIX }, source: "SIMULATED", format: "T20", teamAId: teamIds.IND, teamBId: teamIds.AUS },
      select: { id: true, nextBallSeq: true },
    });
    const scheduled = await tx.match.findFirst({
      where: { id: { startsWith: DEMO_CYCLE_ID_PREFIX }, source: "SIMULATED", format: "T20", status: "SCHEDULED", teamAId: teamIds.IND, teamBId: teamIds.AUS },
      include: { innings: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }],
    });
    const previousMatchIds = [...cycleHistory.map((cycle) => cycle.id), ...(existing ? [existing.id] : [])];
    const previousMaxSeq = previousMatchIds.length
      ? await tx.ball.aggregate({ where: { matchId: { in: previousMatchIds } }, _max: { seq: true } })
      : { _max: { seq: null } };
    const nextBallSeq = Math.max(1, existing?.nextBallSeq ?? 1, ...cycleHistory.map((cycle) => cycle.nextBallSeq), (previousMaxSeq._max.seq ?? 0) + 1);

    let match;
    if (scheduled) {
      match = await tx.match.update({ where: { id: scheduled.id }, data: { status: "LIVE", nextBallSeq, startedAt: null, completedAt: null, currentInningsNumber: 1, resultType: null, winnerTeamId: null, resultSummary: "Simulated demo fixture; not an official cricket score." }, include: { innings: true } });
      const first = match.innings.find((innings) => innings.inningsNumber === 1);
      if (!first) await tx.innings.create({ data: { matchId: match.id, inningsNumber: 1, battingTeamId: teamIds.IND, bowlingTeamId: teamIds.AUS, status: "NOT_STARTED", oversLimit: 20 } });
      const second = match.innings.find((innings) => innings.inningsNumber === 2);
      if (!second) await tx.innings.create({ data: { matchId: match.id, inningsNumber: 2, battingTeamId: teamIds.AUS, bowlingTeamId: teamIds.IND, status: "NOT_STARTED", oversLimit: 20 } });
    } else {
      match = await createDemoCycle(tx, teamIds, newDemoCycleId(), "LIVE", nextBallSeq);
    }
    await ensureScheduledCycle(tx, teamIds, nextBallSeq);
    return { match, created: !scheduled };
  });
}

async function createDemoCycle(tx: Prisma.TransactionClient, teamIds: Record<string, string>, id: string, status: "LIVE" | "SCHEDULED", nextBallSeq: number) {
  const match = await tx.match.create({ data: {
    id, source: "SIMULATED", format: "T20", status,
    teamAId: teamIds.IND, teamBId: teamIds.AUS, venue: "Krikbuzz Demo Oval (Fictional)",
    tossWinnerTeamId: teamIds.IND, tossDecision: "BAT", currentInningsNumber: 1,
    nextBallSeq,
    resultSummary: "Simulated demo fixture; not an official cricket score.",
  } });
  const firstInnings = await tx.innings.create({ data: {
    matchId: match.id, inningsNumber: 1, battingTeamId: teamIds.IND,
    bowlingTeamId: teamIds.AUS, status: "NOT_STARTED", oversLimit: 20,
  } });
  const secondInnings = await tx.innings.create({ data: {
    matchId: match.id, inningsNumber: 2, battingTeamId: teamIds.AUS,
    bowlingTeamId: teamIds.IND, status: "NOT_STARTED", oversLimit: 20,
  } });
  return { ...match, innings: [firstInnings, secondInnings] };
}

async function ensureScheduledCycle(tx: Prisma.TransactionClient, teamIds: Record<string, string>, nextBallSeq: number) {
  const scheduled = await tx.match.findFirst({
    where: { id: { startsWith: DEMO_CYCLE_ID_PREFIX }, source: "SIMULATED", format: "T20", status: "SCHEDULED", teamAId: teamIds.IND, teamBId: teamIds.AUS },
    select: { id: true }, orderBy: [{ createdAt: "asc" }, { id: "asc" }],
  });
  if (scheduled) return scheduled.id;
  const cycle = await createDemoCycle(tx, teamIds, newDemoCycleId(), "SCHEDULED", nextBallSeq);
  return cycle.id;
}
