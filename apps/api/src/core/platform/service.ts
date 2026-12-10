import { eq } from 'drizzle-orm';
import { hashPassword } from '../auth/passwords.js';
import type { Db } from '../db/client.js';
import { type PlatformAdminRow, platformAdmins } from '../db/schema.js';

/** Creates or updates (name + password) a platform admin by e-mail. */
export async function upsertPlatformAdmin(
  db: Db,
  input: { email: string; name: string; password: string },
): Promise<{ admin: PlatformAdminRow; created: boolean }> {
  const email = input.email.trim().toLowerCase();
  const passwordHash = await hashPassword(input.password);
  const [existing] = await db.select().from(platformAdmins).where(eq(platformAdmins.email, email)).limit(1);
  if (existing) {
    const [admin] = await db
      .update(platformAdmins)
      .set({ name: input.name, passwordHash })
      .where(eq(platformAdmins.id, existing.id))
      .returning();
    return { admin: admin!, created: false };
  }
  const [admin] = await db.insert(platformAdmins).values({ email, name: input.name, passwordHash }).returning();
  return { admin: admin!, created: true };
}

export function platformAdminToDto(admin: { id: string; email: string; name: string }) {
  return { id: admin.id, email: admin.email, name: admin.name };
}
