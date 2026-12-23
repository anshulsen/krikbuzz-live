function clean(value: string): string {
  return value
    .replace(/\b(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?|https?):\/\/[^\s'"<>]+/gi, "[REDACTED_URL]")
    .replace(/\bBearer\s+[^\s,;]+/gi, "Bearer [REDACTED]")
    .replace(/\beyJ[A-Za-z0-9_-]*\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g, "[REDACTED_TOKEN]")
    .replace(/(password|passwd|secret|api[_-]?key|token|authorization)\s*[:=]\s*[^\s,;]+/gi, "$1=[REDACTED]")
    .slice(0, 1200);
}

function metadata(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object") return undefined;
  const input = value as Record<string, unknown>;
  const output: Record<string, unknown> = {};
  if (typeof input.modelName === "string") output.modelName = clean(input.modelName).slice(0, 100);
  if (typeof input.constraint === "string") output.constraint = clean(input.constraint).slice(0, 160);
  if (typeof input.target === "string") output.target = clean(input.target).slice(0, 160);
  else if (Array.isArray(input.target)) output.target = input.target.filter((entry): entry is string => typeof entry === "string").slice(0, 12).map((entry) => clean(entry).slice(0, 100));
  return Object.keys(output).length ? output : undefined;
}

function errorLevel(value: unknown) {
  if (!value || typeof value !== "object") return { name: "UnknownError" };
  const input = value as Record<string, unknown>;
  const output: Record<string, unknown> = {
    name: typeof input.name === "string" ? clean(input.name).slice(0, 100) : "UnknownError",
  };
  if (typeof input.message === "string") output.message = clean(input.message);
  if (typeof input.code === "string" && /^P\d{4}$/.test(input.code)) output.code = input.code;
  const safeMeta = metadata(input.meta);
  if (safeMeta) output.meta = safeMeta;
  if (typeof input.clientVersion === "string") output.clientVersion = clean(input.clientVersion).slice(0, 40);
  return output;
}

export function prismaErrorDetails(error: unknown) {
  const result = errorLevel(error);
  if (error && typeof error === "object") {
    const cause = (error as { cause?: unknown }).cause;
    if (cause && cause !== error) result.cause = errorLevel(cause);
  }
  return result;
}

function safeUrlShape(value: string | undefined) {
  if (!value) return { configured: false };
  try {
    const url = new URL(value);
    const parameterNames = [...url.searchParams.keys()].sort();
    const sslmode = url.searchParams.get("sslmode");
    const pooler = url.hostname.includes(".pooler.supabase.com");
    return {
      configured: true,
      protocol: url.protocol,
      port: url.port || (url.protocol === "postgresql:" ? "5432" : "default"),
      endpointClass: pooler ? "supabase-pooler" : "direct-or-other",
      databaseName: url.pathname === "/postgres" ? "postgres" : "configured",
      parameterNames,
      ...(sslmode && ["disable", "prefer", "require", "verify-ca", "verify-full"].includes(sslmode) ? { sslmode } : {}),
      ...(url.searchParams.has("pgbouncer") ? { pgbouncer: url.searchParams.get("pgbouncer") === "true" } : {}),
    };
  } catch {
    return { configured: true, parseable: false };
  }
}

export function prismaRuntimeMetadata() {
  const runtime = safeUrlShape(process.env.DATABASE_URL);
  const direct = safeUrlShape(process.env.DIRECT_URL);
  const runtimeUrl = process.env.DATABASE_URL;
  const directUrl = process.env.DIRECT_URL;
  let sameEndpoint = false;
  if (runtimeUrl && directUrl) {
    try {
      const a = new URL(runtimeUrl);
      const b = new URL(directUrl);
      sameEndpoint = a.hostname === b.hostname && a.port === b.port && a.pathname === b.pathname;
    } catch { sameEndpoint = false; }
  }
  return {
    platform: process.platform,
    nodeVersion: process.version,
    workingDirectory: process.cwd(),
    nodeEnv: process.env.NODE_ENV ?? "unset",
    runtimeDatabase: runtime,
    directDatabase: direct,
    runtimeAndDirectSameEndpoint: sameEndpoint,
    proxyVariablesConfigured: ["HTTPS_PROXY", "https_proxy", "HTTP_PROXY", "http_proxy", "ALL_PROXY", "all_proxy"].filter((name) => Boolean(process.env[name])),
    customCaEnvironmentConfigured: Boolean(process.env.NODE_EXTRA_CA_CERTS || process.env.SSL_CERT_FILE),
    queryEngineOverrideConfigured: Boolean(process.env.PRISMA_QUERY_ENGINE_LIBRARY),
  };
}
