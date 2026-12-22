export type UserRole = "FAN" | "ADMIN";

export type UserRecord = {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
  role: UserRole;
  createdAt: Date;
  updatedAt: Date;
};

export type SafeUser = Omit<UserRecord, "passwordHash">;

export type AuthRepository = {
  findByEmail(email: string): Promise<UserRecord | null>;
  create(input: Pick<UserRecord, "name" | "email" | "passwordHash">): Promise<UserRecord>;
};

export type AuthenticatedUser = { id: string; role: UserRole };

declare global {
  namespace Express {
    interface Request {
      user?: AuthenticatedUser;
    }
  }
}
