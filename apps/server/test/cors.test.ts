import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { corsOptions, isAllowedCorsOrigin, isAllowedRequestOrigin } from "../src/config/cors.js";

describe("production CORS policy", () => {
  it("allows only exact configured browser origins in production", () => {
    const allowed = ["https://krikbuzz.example", "https://preview.krikbuzz.example"];
    assert.equal(isAllowedCorsOrigin("https://krikbuzz.example", allowed), true);
    assert.equal(isAllowedCorsOrigin("https://krikbuzz.example.attacker.test", allowed), false);
    assert.equal(isAllowedCorsOrigin("https://krikbuzz.example/", allowed), false);
    assert.equal(isAllowedRequestOrigin(undefined, allowed, "production"), true);
    assert.equal(isAllowedRequestOrigin("https://untrusted.example", allowed, "production"), false);
  });

  it("keeps local development origins usable and denies other production origins", () => {
    const decide = (environment: string, origin?: string) => new Promise<boolean>((resolve, reject) => {
      corsOptions(["https://krikbuzz.example"], environment).origin!(origin, (error, result) => error ? reject(error) : resolve(result === true));
    });
    return Promise.all([
      decide("production", "https://krikbuzz.example").then((allowed) => assert.equal(allowed, true)),
      decide("production", "https://untrusted.example").then((allowed) => assert.equal(allowed, false)),
      decide("production").then((allowed) => assert.equal(allowed, true)),
      decide("development", "http://localhost:5173").then((allowed) => assert.equal(allowed, true)),
    ]);
  });
});
