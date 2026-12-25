// Idempotent seed for the launch subject catalogue (official NaCCA names;
// familiar pre-reform names kept in descriptions for findability).
// Run with: pnpm prisma db seed
import { config } from 'dotenv';
import { PrismaPg } from '@prisma/adapter-pg';

import { PrismaClient } from '../src/generated/prisma/client.js';

config({ path: '.env.local' });
config({ path: '.env' });

const SUBJECTS = [
  {
    name: 'Biology',
    slug: 'biology',
    description: 'Cells, genetics, ecology and the human body for SHS.',
  },
  {
    name: 'Chemistry',
    slug: 'chemistry',
    description: 'Atoms, bonding, reactions and organic chemistry for SHS.',
  },
  {
    name: 'Physics',
    slug: 'physics',
    description: 'Forces, motion, electricity, waves and energy for SHS.',
  },
  {
    name: 'Additional Mathematics',
    slug: 'additional-mathematics',
    description:
      'Calculus, vectors and trigonometry (formerly Elective Maths).',
  },
  {
    name: 'Mathematics',
    slug: 'mathematics',
    description: 'Core maths: algebra, geometry, statistics and probability.',
  },
  {
    name: 'General Science',
    slug: 'general-science',
    description: 'Integrated science for SHS: biology, chemistry and physics.',
  },
];

async function main() {
  const databaseUrl = process.env['DATABASE_URL'];
  if (!databaseUrl) {
    throw new Error('DATABASE_URL environment variable is not set');
  }
  const adapter = new PrismaPg({ connectionString: databaseUrl });
  const prisma = new PrismaClient({ adapter });
  try {
    for (const subject of SUBJECTS) {
      await prisma.subject.upsert({
        where: { slug: subject.slug },
        update: { name: subject.name, description: subject.description },
        create: subject,
      });
    }
    console.log(`Seeded ${SUBJECTS.length} subjects`);
  } finally {
    await prisma.$disconnect();
  }
}

void main();
