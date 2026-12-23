import type { NextFunction, Request, Response } from "express";

/** Normalizes the stable public demo ID for every match-scoped HTTP API. */
export function createDemoAliasMiddleware(resolve: () => Promise<string>) {
  return async (request: Request, _response: Response, next: NextFunction) => {
    const url = request.url ?? "";
    if (!/^\/matches\/demo(?=\/|\?|$)/.test(url)) return next();
    try {
      const activeId = await resolve();
      if (!/^[A-Za-z0-9_-]{1,30}$/.test(activeId)) return next(new Error("Resolved demo match ID is invalid"));
      request.url = url.replace(/^\/matches\/demo(?=\/|\?|$)/, `/matches/${activeId}`);
      return next();
    } catch (error) { return next(error); }
  };
}
