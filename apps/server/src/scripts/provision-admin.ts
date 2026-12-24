import "dotenv/config";
import { hash } from "bcryptjs";
import { prisma } from "../lib/prisma.js";

async function provisionAdmin() {
  const email = process.env.ADMIN_EMAIL?.trim().toLowerCase();
  const password = process.env.ADMIN_PASSWORD;
  const name = process.env.ADMIN_NAME?.trim() || "Krikbuzz Admin";
  if (!email || email.length > 254 || !/^\S+@\S+\.\S+$/.test(email)) {
    throw new Error("ADMIN_EMAIL must be a valid email address");
  }
  if (!password || Buffer.byteLength(password, "utf8") < 12 || Buffer.byteLength(password, "utf8") > 72) {
    throw new Error("ADMIN_PASSWORD must be between 12 and 72 UTF-8 bytes");
  }
  if (name.length < 1 || name.length > 80) throw new Error("ADMIN_NAME must be between 1 and 80 characters");

  const passwordHash = await hash(password, 12);
  await prisma.user.upsert({
    where: { email },
    create: { email, name, passwordHash, role: "ADMIN" },
    update: { name, passwordHash, role: "ADMIN" },
    select: { id: true },
  });
  console.info("Admin account provisioned.");
}

try {
  await provisionAdmin();
} catch {
  console.error("Admin provisioning failed. Check the required variables and database connectivity.");
  process.exitCode = 1;
} finally {
  await prisma.$disconnect().catch(() => {
    console.error("Admin provisioning could not close the database connection cleanly.");
  });
}
