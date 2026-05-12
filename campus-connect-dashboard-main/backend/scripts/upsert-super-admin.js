import dotenv from "dotenv";
import { PrismaClient } from "@prisma/client";
import { syncSuperAdminFromEnv } from "../src/bootstrap/superAdminSync.js";

dotenv.config({ override: true });

const prisma = new PrismaClient();

async function main() {
  await syncSuperAdminFromEnv(prisma);
}

main()
  .catch((error) => {
    console.error(error);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
