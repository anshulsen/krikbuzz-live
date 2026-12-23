export type SimulatorFailureStage = "lease-renewal" | "match-loading" | "lineup-loading" | "delivery-persistence-transaction";

export class SimulatorStageError extends Error {
  constructor(readonly stage: SimulatorFailureStage, readonly originalError: unknown) {
    super(originalError instanceof Error ? originalError.message : "Simulator operation failed", { cause: originalError });
    this.name = "SimulatorStageError";
  }
}

export async function atSimulatorStage<T>(stage: SimulatorFailureStage, operation: () => Promise<T>): Promise<T> {
  try { return await operation(); }
  catch (error) { throw new SimulatorStageError(stage, error); }
}

function cleanString(value: string) {
  return value
    .replace(/\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|https?):\/\/[^\s'"<>]+/gi, "[REDACTED_URL]")
    .replace(/\bBearer\s+[^\s,;]+/gi, "Bearer [REDACTED]")
    .replace(/\beyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, "[REDACTED_TOKEN]")
    .replace(/\b(password|passwd|secret|api[_-]?key|token|authorization)\s*[:=]\s*[^\s,;]+/gi, "$1=[REDACTED]")
    .slice(0, 1200);
}

function safeMetadata(value: unknown) {
  if (!value || typeof value !== "object") return undefined;
  const input = value as Record<string, unknown>;
  const output: Record<string, string | string[]> = {};
  if (typeof input.modelName === "string") output.modelName = cleanString(input.modelName).slice(0, 100);
  if (typeof input.constraint === "string") output.constraint = cleanString(input.constraint).slice(0, 160);
  if (typeof input.target === "string") output.target = cleanString(input.target).slice(0, 160);
  else if (Array.isArray(input.target)) output.target = input.target.filter((item): item is string => typeof item === "string").slice(0, 12).map((item) => cleanString(item).slice(0, 100));
  return Object.keys(output).length ? output : undefined;
}

export function simulatorErrorDetails(error: unknown) {
  const staged = error instanceof SimulatorStageError ? error : undefined;
  const original = staged?.originalError ?? error;
  const record = original && typeof original === "object" ? original as { name?: unknown; message?: unknown; code?: unknown; meta?: unknown } : undefined;
  const name = typeof record?.name === "string" ? record.name : original instanceof Error ? original.name : "UnknownError";
  const message = typeof record?.message === "string" ? cleanString(record.message) : undefined;
  const code = typeof record?.code === "string" && /^P\d{4}$/.test(record.code) ? record.code : undefined;
  const prismaError = name === "PrismaClientKnownRequestError" || code !== undefined;
  return {
    stage: staged?.stage ?? "unclassified",
    name,
    ...(message ? { message } : {}),
    ...(prismaError && code ? { code } : {}),
    ...(prismaError && safeMetadata(record?.meta) ? { meta: safeMetadata(record?.meta) } : {}),
  };
}
