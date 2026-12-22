import { compare, hash } from "bcryptjs";
import { Router } from "express";
import { z } from "zod";
import { createAccessToken } from "../auth/tokens.js";
import type { AuthRepository, SafeUser, UserRecord } from "../auth/types.js";

const signupSchema = z.object({
  name: z.string().trim().min(1).max(80),
  email: z.string().trim().email().max(254).transform((email) => email.toLowerCase()),
  password: z.string().min(8).max(72).refine((password) => Buffer.byteLength(password, "utf8") <= 72),
}).strict();

const loginSchema = z.object({
  email: z.string().trim().email().max(254).transform((email) => email.toLowerCase()),
  password: z.string().min(1).max(72),
}).strict();

const safeUser = ({ passwordHash: _passwordHash, ...user }: UserRecord): SafeUser => user;

function validationError(message: string) {
  return { error: { message, code: "VALIDATION_ERROR" } };
}

export function createAuthRouter(repository: AuthRepository, jwtSecret: string) {
  const router = Router();

  router.post("/signup", async (request, response) => {
    const parsed = signupSchema.safeParse(request.body);
    if (!parsed.success) return response.status(400).json(validationError("Invalid signup details"));

    const { name, email, password } = parsed.data;
    try {
      const passwordHash = await hash(password, 12);
      const user = await repository.create({ name, email, passwordHash });
      const token = await createAccessToken(user, jwtSecret);
      return response.status(201).json({ token, user: safeUser(user) });
    } catch (error) {
      if (typeof error === "object" && error !== null && "code" in error && error.code === "P2002") {
        return response.status(409).json({ error: { message: "Email is already registered", code: "EMAIL_EXISTS" } });
      }
      throw error;
    }
  });

  router.post("/login", async (request, response) => {
    const parsed = loginSchema.safeParse(request.body);
    if (!parsed.success) return response.status(400).json(validationError("Invalid login details"));

    const user = await repository.findByEmail(parsed.data.email);
    const validPassword = user ? await compare(parsed.data.password, user.passwordHash) : false;
    if (!user || !validPassword) {
      return response.status(401).json({ error: { message: "Invalid email or password", code: "INVALID_CREDENTIALS" } });
    }

    const token = await createAccessToken(user, jwtSecret);
    return response.status(200).json({ token, user: safeUser(user) });
  });

  return router;
}
