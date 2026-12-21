// One-off, idempotent backfill: copies each existing user's Clerk profile
// image URL into User.imageUrl so teacher avatars work for accounts created
// before the field existed. New/updated accounts are kept in sync by the
// Clerk webhook. Run once with: pnpm tsx prisma/backfill-user-images.ts
import { clerkClient } from '@clerk/express';
import { PrismaPg } from '@prisma/adapter-pg';
import { config } from 'dotenv';

import { PrismaClient } from '../src/generated/prisma/client.js';

config({ path: '.env.local' });
config({ path: '.env' });

const PAGE_SIZE = 100;

async function main() {
  const databaseUrl = process.env['DATABASE_URL'];
  if (!databaseUrl) {
    throw new Error('DATABASE_URL environment variable is not set');
  }
  const adapter = new PrismaPg({ connectionString: databaseUrl });
  const prisma = new PrismaClient({ adapter });

  let updated = 0;
  let unchanged = 0;
  let missing = 0;

  try {
    for (let offset = 0; ; offset += PAGE_SIZE) {
      const { data: clerkUsers } = await clerkClient.users.getUserList({
        limit: PAGE_SIZE,
        offset,
      });
      if (clerkUsers.length === 0) break;

      for (const clerkUser of clerkUsers) {
        const imageUrl = clerkUser.imageUrl ?? null;
        if (!imageUrl) {
          missing += 1;
          continue;
        }
        const existing = await prisma.user.findUnique({
          where: { id: clerkUser.id },
          select: { imageUrl: true },
        });
        // Only update rows that exist in our DB (no accidental provisioning)
        // and actually changed, so re-runs are safe.
        if (!existing) {
          missing += 1;
          continue;
        }
        if (existing.imageUrl === imageUrl) {
          unchanged += 1;
          continue;
        }
        await prisma.user.update({
          where: { id: clerkUser.id },
          data: { imageUrl },
        });
        updated += 1;
      }

      if (clerkUsers.length < PAGE_SIZE) break;
    }

    console.log(
      `Backfilled ${updated} user image(s); ${unchanged} already current; ${missing} skipped.`,
    );
  } finally {
    await prisma.$disconnect();
  }
}

void main();
