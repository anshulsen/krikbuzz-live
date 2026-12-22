export type GeminiFailureClass = "TIMEOUT" | "RATE_LIMITED" | "UNAVAILABLE" | "MALFORMED";

export class GeminiServiceError extends Error {
  constructor(readonly failureClass: GeminiFailureClass) { super(failureClass); this.name = "GeminiServiceError"; }
}

type GeminiPayload = { promptFeedback?: { blockReason?: string }; candidates?: Array<{ finishReason?: string; content?: { parts?: Array<{ text?: string }> } }> };

export class GeminiJsonClient {
  constructor(private readonly apiKey: string | undefined, private readonly model: string, private readonly timeoutMs: number, private readonly fetcher: typeof fetch = fetch) {}

  async generateJson<T>(system: string, input: unknown): Promise<T> {
    if (!this.apiKey) throw new GeminiServiceError("UNAVAILABLE");
    let response: Response;
    try {
      response = await this.fetcher(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(this.model)}:generateContent`, {
        method: "POST",
        headers: { "content-type": "application/json", "x-goog-api-key": this.apiKey },
        signal: AbortSignal.timeout(this.timeoutMs),
        body: JSON.stringify({
          systemInstruction: { parts: [{ text: system }] },
          contents: [{ role: "user", parts: [{ text: JSON.stringify(input) }] }],
          generationConfig: { temperature: 0, maxOutputTokens: 220, responseMimeType: "application/json" },
          safetySettings: [
            { category: "HARM_CATEGORY_HARASSMENT", threshold: "BLOCK_ONLY_HIGH" },
            { category: "HARM_CATEGORY_HATE_SPEECH", threshold: "BLOCK_ONLY_HIGH" },
            { category: "HARM_CATEGORY_SEXUALLY_EXPLICIT", threshold: "BLOCK_ONLY_HIGH" },
            { category: "HARM_CATEGORY_DANGEROUS_CONTENT", threshold: "BLOCK_ONLY_HIGH" },
          ],
        }),
      });
    } catch (error) {
      const name = error instanceof Error ? error.name : "";
      throw new GeminiServiceError(name === "TimeoutError" || name === "AbortError" ? "TIMEOUT" : "UNAVAILABLE");
    }
    if (response.status === 429) throw new GeminiServiceError("RATE_LIMITED");
    if (!response.ok) throw new GeminiServiceError("UNAVAILABLE");
    let payload: GeminiPayload;
    try { payload = await response.json() as GeminiPayload; }
    catch { throw new GeminiServiceError("MALFORMED"); }
    const candidate = payload.candidates?.[0];
    if (payload.promptFeedback?.blockReason || candidate?.finishReason === "SAFETY") throw new GeminiServiceError("MALFORMED");
    const text = candidate?.content?.parts?.map((part) => part.text ?? "").join("");
    if (!text) throw new GeminiServiceError("MALFORMED");
    try { return JSON.parse(text) as T; }
    catch { throw new GeminiServiceError("MALFORMED"); }
  }
}
