import { PrismaService } from '../../src/infrastructure/database/prisma.service';

/** Shared context passed by scripts/seed-showcase.ts to each vertical's seeder. */
export interface ShowcaseCtx {
  prisma: PrismaService;
  /** Staff user used for createdBy / updatedBy / approvedBy. */
  adminId: string;
  now: Date;
  /** When true, retire (archive + rename slug) existing showcase products and recreate them. */
  refresh: boolean;
  /** ProductCategory.key -> id (categories already exist; create any missing one you need). */
  cats: Map<string, string>;
}

/** Shared marker so showcase rows are recognisable everywhere. */
export const SHOWCASE_SOURCE = 'SHOWCASE SAMPLE DATA - fictional provider, indicative figures, not an offer';
