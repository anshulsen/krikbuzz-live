import type { CorsOptions } from "cors";

export function isAllowedCorsOrigin(origin: string, allowedOrigins: readonly string[]) {
  return allowedOrigins.includes(origin);
}

export function isAllowedRequestOrigin(origin: string | undefined, allowedOrigins: readonly string[], environment: string) {
  return origin === undefined || environment !== "production" || isAllowedCorsOrigin(origin, allowedOrigins);
}

export function corsOptions(allowedOrigins: readonly string[], environment: string): CorsOptions {
  return {
    origin(origin, callback) {
      // Requests without an Origin header are server-to-server or same-origin and are not CORS requests.
      if (isAllowedRequestOrigin(origin, allowedOrigins, environment)) {
        callback(null, true);
        return;
      }
      callback(null, false);
    },
  };
}
