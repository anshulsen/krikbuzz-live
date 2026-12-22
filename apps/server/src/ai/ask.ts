import { GeminiJsonClient, GeminiServiceError } from "./gemini.js";
import { PrismaAiFacts } from "./facts.js";

const SYSTEM = `Answer only from the supplied persisted match facts. Do not produce prose or factual values. Return JSON only in one of these forms: {"unsupported":true,"claims":[]} or {"unsupported":false,"claims":[{"factId":"exact-id-from-input"}]}. Use one to six fact IDs that directly support an answer. If the requested information is absent, return unsupported=true. Never invent or transform a fact.`;
type ModelAnswer = { unsupported?: unknown; claims?: unknown };
export class UnsupportedMatchQuestion extends Error { constructor() { super("The stored match data does not support this question"); this.name = "UnsupportedMatchQuestion"; } }
export class InvalidMatchAnswer extends Error { constructor() { super("The provider returned invalid fact references"); this.name = "InvalidMatchAnswer"; } }

export class AskMatchService {
  constructor(private readonly facts: Pick<PrismaAiFacts, "forMatch">, private readonly gemini: GeminiJsonClient) {}

  async answer(matchId: string, question: string) {
    const set = await this.facts.forMatch(matchId);
    if (!set) return null;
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
    const claims = ids.map((factId) => {
      const fact = byId.get(factId)!;
      return { factId: fact.factId, value: fact.value, text: fact.display };
    });
    return { supported: true as const, claims, answer: claims.map((claim) => claim.text).join(". ") };
  }
}
