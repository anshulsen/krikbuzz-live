import type { Prisma, PrismaClient } from "../generated/prisma/client.js";

const teamSelect = {
  id: true, name: true, shortName: true, kind: true,
  country: { select: { id: true, name: true, code: true } },
} satisfies Prisma.TeamSelect;

const playerSelect = {
  id: true, fullName: true, displayName: true, role: true,
  team: { select: { id: true, name: true, shortName: true } },
  country: { select: { id: true, name: true, code: true } },
} satisfies Prisma.PlayerSelect;

export class PrismaDiscoveryRepository {
  constructor(private readonly db: PrismaClient) {}

  async listSeries(input: { q?: string; format?: "T20" | "ODI" | "TEST"; page: number; pageSize: number }) {
    const where: Prisma.SeriesWhereInput = {
      ...(input.q ? { name: { contains: input.q, mode: "insensitive" } } : {}),
      ...(input.format ? { matches: { some: { format: input.format } } } : {}),
    };
    const [total, rows] = await Promise.all([
      this.db.series.count({ where }),
      this.db.series.findMany({
        where, orderBy: [{ startsAt: "desc" }, { name: "asc" }, { id: "asc" }],
        skip: (input.page - 1) * input.pageSize, take: input.pageSize,
        include: { country: { select: { id: true, name: true, code: true } }, _count: { select: { matches: true } } },
      }),
    ]);
    const ids = rows.map((row) => row.id);
    const formats = ids.length ? await this.db.match.findMany({
      where: { seriesId: { in: ids } }, select: { seriesId: true, format: true }, distinct: ["seriesId", "format"],
    }) : [];
    const formatsBySeries = new Map<string, Set<string>>();
    for (const row of formats) if (row.seriesId) {
      const values = formatsBySeries.get(row.seriesId) ?? new Set<string>();
      values.add(row.format); formatsBySeries.set(row.seriesId, values);
    }
    return {
      items: rows.map(({ _count, ...row }) => ({ ...row, formats: [...(formatsBySeries.get(row.id) ?? [])].sort(), matchCount: _count.matches })),
      total, page: input.page, pageSize: input.pageSize, totalPages: Math.ceil(total / input.pageSize),
    };
  }

  async getSeries(id: string, matchPage: number, matchPageSize: number) {
    const [series, totalMatches] = await Promise.all([
      this.db.series.findUnique({ where: { id }, include: { country: { select: { id: true, name: true, code: true } } } }),
      this.db.match.count({ where: { seriesId: id } }),
    ]);
    if (!series) return null;
    const [matches, formatRows, teamARows, teamBRows] = await Promise.all([
      this.db.match.findMany({
        where: { seriesId: id }, orderBy: [{ scheduledStartAt: "asc" }, { id: "asc" }],
        skip: (matchPage - 1) * matchPageSize, take: matchPageSize,
        include: { teamA: { select: teamSelect }, teamB: { select: teamSelect }, winnerTeam: { select: teamSelect } },
      }),
      this.db.match.findMany({ where: { seriesId: id }, select: { format: true }, distinct: ["format"] }),
      this.db.match.groupBy({ by: ["teamAId"], where: { seriesId: id } }),
      this.db.match.groupBy({ by: ["teamBId"], where: { seriesId: id } }),
    ]);
    const formats = formatRows.map((row) => row.format).sort();
    const teamIds = [...new Set([...teamARows.map((row) => row.teamAId), ...teamBRows.map((row) => row.teamBId)])];
    const participatingTeams = teamIds.length ? await this.db.team.findMany({ where: { id: { in: teamIds } }, select: teamSelect, orderBy: [{ name: "asc" }, { id: "asc" }] }) : [];
    return {
      series: { ...series, formats, participatingTeams },
      matches: matches.map(({ teamA, teamB, winnerTeam, ...match }) => ({
        ...match, teamA, teamB, winnerTeam,
      })),
      pagination: { page: matchPage, pageSize: matchPageSize, total: totalMatches, totalPages: Math.ceil(totalMatches / matchPageSize) },
    };
  }

  async listTeams(input: { q?: string; countryId?: string; kind?: "NATIONAL" | "FRANCHISE" | "DOMESTIC"; page: number; pageSize: number }) {
    const where: Prisma.TeamWhereInput = {
      ...(input.q ? { OR: [
        { name: { contains: input.q, mode: "insensitive" } },
        { shortName: { contains: input.q, mode: "insensitive" } },
      ] } : {}),
      ...(input.countryId ? { countryId: input.countryId } : {}),
      ...(input.kind ? { kind: input.kind } : {}),
    };
    const [total, items, countries] = await Promise.all([
      this.db.team.count({ where }),
      this.db.team.findMany({ where, orderBy: [{ name: "asc" }, { id: "asc" }], skip: (input.page - 1) * input.pageSize, take: input.pageSize, select: teamSelect }),
      this.db.country.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
    ]);
    return { items, countries, total, page: input.page, pageSize: input.pageSize, totalPages: Math.ceil(total / input.pageSize) };
  }

  async getTeam(id: string) {
    const team = await this.db.team.findUnique({ where: { id }, select: {
      ...teamSelect,
      players: { orderBy: [{ fullName: "asc" }, { id: "asc" }], select: playerSelect },
      teamAMatches: { orderBy: [{ updatedAt: "desc" }, { id: "desc" }], take: 12,
        include: { teamA: { select: teamSelect }, teamB: { select: teamSelect }, winnerTeam: { select: teamSelect }, series: { select: { id: true, name: true, season: true } } } },
      teamBMatches: { orderBy: [{ updatedAt: "desc" }, { id: "desc" }], take: 12,
        include: { teamA: { select: teamSelect }, teamB: { select: teamSelect }, winnerTeam: { select: teamSelect }, series: { select: { id: true, name: true, season: true } } } },
    } });
    if (!team) return null;
    const matchMap = new Map([...team.teamAMatches, ...team.teamBMatches].map((match) => [match.id, match]));
    const matches = [...matchMap.values()].sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime()).slice(0, 12);
    const seriesRefs = await this.db.match.groupBy({ by: ["seriesId"], where: { seriesId: { not: null }, OR: [{ teamAId: id }, { teamBId: id }] } });
    const series = seriesRefs.length ? await this.db.series.findMany({ where: { id: { in: seriesRefs.flatMap((row) => row.seriesId ? [row.seriesId] : []) } }, orderBy: [{ startsAt: "desc" }, { name: "asc" }], select: { id: true, name: true, season: true } }) : [];
    const { teamAMatches: _a, teamBMatches: _b, ...summary } = team;
    return { team: { ...summary, matches, series } };
  }

  async listPlayers(input: { q?: string; countryId?: string; teamId?: string; role?: "BATTER" | "WICKET_KEEPER" | "ALL_ROUNDER" | "BOWLER"; page: number; pageSize: number }) {
    const where: Prisma.PlayerWhereInput = {
      ...(input.q ? { OR: [
        { fullName: { contains: input.q, mode: "insensitive" } },
        { displayName: { contains: input.q, mode: "insensitive" } },
      ] } : {}),
      ...(input.countryId ? { countryId: input.countryId } : {}),
      ...(input.teamId ? { teamId: input.teamId } : {}),
      ...(input.role ? { role: input.role } : {}),
    };
    const [total, items, countries, teams] = await Promise.all([
      this.db.player.count({ where }),
      this.db.player.findMany({ where, orderBy: [{ fullName: "asc" }, { id: "asc" }], skip: (input.page - 1) * input.pageSize, take: input.pageSize, select: playerSelect }),
      this.db.country.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true } }),
      this.db.team.findMany({ orderBy: { name: "asc" }, select: { id: true, name: true, shortName: true } }),
    ]);
    return { items, countries, teams, total, page: input.page, pageSize: input.pageSize, totalPages: Math.ceil(total / input.pageSize) };
  }

  async getPlayer(id: string) {
    const player = await this.db.player.findUnique({ where: { id }, select: playerSelect });
    return player ? { player } : null;
  }
}
