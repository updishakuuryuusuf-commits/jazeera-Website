import bcrypt from "bcryptjs";

export async function syncSuperAdminFromEnv(prisma) {
  const email = process.env.SUPER_ADMIN_EMAIL;
  const name = process.env.SUPER_ADMIN_NAME || "Super Admin";
  const password = process.env.SUPER_ADMIN_PASSWORD;

  if (!email || !password) {
    console.warn("[auth] SUPER_ADMIN_EMAIL or SUPER_ADMIN_PASSWORD is missing; skipping sync");
    return;
  }

  const role = await prisma.role.upsert({
    where: { name: "SUPER_ADMIN" },
    update: {},
    create: { name: "SUPER_ADMIN" },
  });

  const passwordHash = await bcrypt.hash(password, 10);
  const desiredNumber = "ADMIN001";
  const existingByNumber = await prisma.user.findUnique({
    where: { number: desiredNumber },
    select: { email: true },
  });
  const safeNumber =
    existingByNumber && existingByNumber.email !== email ? "JHADMIN001" : desiredNumber;

  await prisma.user.upsert({
    where: { email },
    update: {
      full_name: name,
      password_hash: passwordHash,
      roleId: role.id,
      number: safeNumber,
    },
    create: {
      full_name: name,
      email,
      password_hash: passwordHash,
      roleId: role.id,
      number: safeNumber,
    },
  });

  console.log(`[auth] super admin synced from .env: ${email}`);
}
