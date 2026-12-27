import { copyFile, mkdir, readdir } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const serverDirectory = dirname(fileURLToPath(import.meta.url));
const generatedDirectory = join(serverDirectory, "src/generated/prisma");
const compiledDirectory = join(serverDirectory, "dist/generated/prisma");
const engineFiles = (await readdir(generatedDirectory)).filter(
  (filename) => filename.startsWith("libquery_engine-") && filename.endsWith(".node"),
);

if (engineFiles.length === 0) {
  throw new Error(`No Prisma query engine found in ${generatedDirectory}`);
}

await mkdir(compiledDirectory, { recursive: true });

for (const filename of engineFiles) {
  await copyFile(join(generatedDirectory, filename), join(compiledDirectory, filename));
}
