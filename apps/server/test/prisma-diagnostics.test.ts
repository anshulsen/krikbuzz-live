import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { prismaErrorDetails } from "../src/lib/prisma-diagnostics.js";

describe("Prisma initialization diagnostic redaction", () => {
  it("preserves the original error and cause while redacting sensitive values", () => {
    const cause = Object.assign(new Error("connection to postgresql://user:secret@db.example/db failed"), { code: "P1001" });
    const error = Object.assign(new Error("could not use token=hidden-value"), {
      name: "PrismaClientInitializationError", clientVersion: "6.19.3", cause,
    });
    const details = prismaErrorDetails(error);
    assert.equal(details.name, "PrismaClientInitializationError");
    assert.match(String(details.message), /token=\[REDACTED\]/);
    assert.equal((details.cause as { code?: string }).code, "P1001");
    assert.match(String((details.cause as { message?: string }).message), /\[REDACTED_URL\]/);
    assert.equal(JSON.stringify(details).includes("secret"), false);
    assert.equal(JSON.stringify(details).includes("hidden-value"), false);
  });
});
