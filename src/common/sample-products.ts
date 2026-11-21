import { Env } from '../config/env';
import { Prisma } from '../generated/prisma/client';

/**
 * Public queries must never return `is_sample` products: their rates, fees and premiums are invented for UI
 * development, and a fabricated regulated figure that gets indexed or quoted by the chatbot is a compliance
 * problem, not a cosmetic one. Admin queries do not use this, so samples stay visible (and labelled) in the panel.
 * `PUBLIC_INCLUDE_SAMPLES` is a dev/e2e switch that env validation refuses in production.
 */
export function excludeSamples(env: Pick<Env, 'PUBLIC_INCLUDE_SAMPLES'>): Prisma.ProductWhereInput {
  return env.PUBLIC_INCLUDE_SAMPLES ? {} : { isSample: false };
}
