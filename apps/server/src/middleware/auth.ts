import type { NextFunction, Request, Response } from "express";
import { verifyAccessToken } from "../auth/tokens.js";
import type { UserRole } from "../auth/types.js";

const unauthorized = (response: Response) =>
  response.status(401).json({ error: { message: "Authentication required" } });

export function requireAuth(secret: string) {
  return async (request: Request, response: Response, next: NextFunction) => {
    const authorization = request.get("authorization");
    const match = authorization?.match(/^Bearer ([^\s]+)$/i);
    if (!match) return unauthorized(response);

    try {
      request.user = await verifyAccessToken(match[1], secret);
      next();
    } catch {
      unauthorized(response);
    }
  };
}

export function requireRole(...allowedRoles: UserRole[]) {
  return (request: Request, response: Response, next: NextFunction) => {
    if (!request.user) {
      return response.status(401).json({ error: { message: "Authentication required" } });
    }
    if (!allowedRoles.includes(request.user.role)) {
      return response.status(403).json({ error: { message: "Insufficient permissions" } });
    }
    next();
  };
}
