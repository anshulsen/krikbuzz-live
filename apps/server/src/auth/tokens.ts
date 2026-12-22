import { SignJWT, jwtVerify } from "jose";
import type { UserRole } from "./types.js";

const issuer = "krikbuzz-live";
const audience = "krikbuzz-live-api";
const expiration = "1h";

const secretKey = (secret: string) => new TextEncoder().encode(secret);

export async function createAccessToken(
  user: { id: string; role: UserRole },
  secret: string,
): Promise<string> {
  return new SignJWT({ role: user.role })
    .setProtectedHeader({ alg: "HS256", typ: "JWT" })
    .setSubject(user.id)
    .setIssuer(issuer)
    .setAudience(audience)
    .setIssuedAt()
    .setExpirationTime(expiration)
    .sign(secretKey(secret));
}

export async function verifyAccessToken(token: string, secret: string) {
  const { payload } = await jwtVerify(token, secretKey(secret), {
    issuer,
    audience,
    algorithms: ["HS256"],
  });

  if (typeof payload.sub !== "string" || (payload.role !== "FAN" && payload.role !== "ADMIN")) {
    throw new Error("Invalid access token claims");
  }

  return { id: payload.sub, role: payload.role } as const;
}
