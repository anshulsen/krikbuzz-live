import { GeminiJsonClient, GeminiServiceError } from "./gemini.js";
import { PrismaAiFacts, type VerifiedFact } from "./facts.js";

const SYSTEM = `Answer only from the supplied persisted match facts. Do not produce prose or factual values. Return JSON only in one of these forms: {"unsupported":true,"claims":[]} or {"unsupported":false,"claims":[{"factId":"exact-id-from-input"}]}. Use one to six fact IDs that directly support an answer. If the requested information is absent, return unsupported=true. Never invent or transform a fact.`;
type ModelAnswer = { unsupported?: unknown; claims?: unknown };
export class UnsupportedMatchQuestion extends Error { constructor() { super("The stored match data does not support this question"); this.name = "UnsupportedMatchQuestion"; } }
export class InvalidMatchAnswer extends Error { constructor() { super("The provider returned invalid fact references"); this.name = "InvalidMatchAnswer"; } }

function renderFacts(facts: VerifiedFact[]) {
  const claims = facts.map((fact) => ({ factId: fact.factId, value: fact.value, text: fact.display }));
  return { supported: true as const, claims, answer: claims.map((claim) => claim.text).join(". ") };
}

function answerCommonQuestion(facts: VerifiedFact[], question: string) {
  const normalized = question.toLowerCase();
  const isTopScorer = /\b(top|highest|most)\b.*\bscor(?:er|ed|ing|e)\b|\bwho scored the most\b/.test(normalized);
  const isTopWicketTaker = /\btop\s+(?:wicket\s+)?taker\b|\b(top|highest|most)\b.*\bwickets?\b|\bwho took the most wickets\b/.test(normalized);
  if (isTopScorer || isTopWicketTaker) {
    const suffix = isTopScorer ? ".runs" : ".wickets";
    const selected = facts.filter((fact) => /\.batter-[^.]+\.runs$|\.bowler-[^.]+\.wickets$/.test(fact.factId) && fact.factId.endsWith(suffix) && typeof fact.value === "number");
    if (selected.length === 0) throw new UnsupportedMatchQuestion();
    const maximum = Math.max(...selected.map((fact) => fact.value as number));
    if (maximum <= 0) throw new UnsupportedMatchQuestion();
    return renderFacts(selected.filter((fact) => fact.value === maximum));
  }
  if (/\b(score|scoring|runs|current total|how many runs)\b/.test(normalized)) {
    const current = facts.find((fact) => fact.factId === "match.current-innings" && typeof fact.value === "number")?.value;
    const innings = current === undefined
      ? [...new Set(facts.map((fact) => fact.factId.match(/^innings-(\d+)\.runs$/)?.[1]).filter((value): value is string => Boolean(value)))].sort((a, b) => Number(b) - Number(a))[0]
      : String(current);
    if (!innings) throw new UnsupportedMatchQuestion();
    const selected = facts.filter((fact) => [`innings-${innings}.runs`, `innings-${innings}.overs`, `innings-${innings}.run-rate`, `innings-${innings}.target`, `innings-${innings}.runs-required`].includes(fact.factId));
    return renderFacts(selected);
  }
  return null;
}

export class AskMatchService {
  constructor(private readonly facts: Pick<PrismaAiFacts, "forMatch">, private readonly gemini: GeminiJsonClient) {}

  async answer(matchId: string, question: string) {
    const set = await this.facts.forMatch(matchId);
    if (!set) return null;
    const common = answerCommonQuestion(set.facts, question);
    if (common) return common;
    let response: ModelAnswer;
    try { response = await this.gemini.generateJson<ModelAnswer>(SYSTEM, { question, facts: set.facts }); }
    catch (error) { throw error instanceof GeminiServiceError ? error : new GeminiServiceError("UNAVAILABLE"); }
    if (typeof response.unsupported !== "boolean" || !Array.isArray(response.claims)) throw new InvalidMatchAnswer();
    if (response.unsupported) {
      if (response.claims.length !== 0) throw new InvalidMatchAnswer();
      throw new UnsupportedMatchQuestion();
    }
    if (response.claims.length < 1 || response.claims.length > 6) throw new UnsupportedMatchQuestion();
    const byId = new Map(set.facts.map((fact) => [fact.factId, fact]));
    const ids = response.claims.map((claim) => {
      if (!claim || typeof claim !== "object" || typeof (claim as { factId?: unknown }).factId !== "string") throw new InvalidMatchAnswer();
      return (claim as { factId: string }).factId;
    });
    if (new Set(ids).size !== ids.length || ids.some((id) => !byId.has(id))) throw new InvalidMatchAnswer();
    return renderFacts(ids.map((factId) => byId.get(factId)!));
  }
}
