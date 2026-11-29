/**
 * Local convenience: outside production, read ./.env into process.env so `pnpm start:dev` and the dev scripts work
 * without exporting the file first. Variables already set in the environment always win, and production never
 * reads the file (it must get its configuration from the real environment / secrets manager).
 *
 * Import this FIRST (before AppModule): some modules read process.env at import time.
 */
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { parseEnv } from 'node:util';

const file = resolve(process.cwd(), '.env');
if (process.env.NODE_ENV !== 'production' && existsSync(file)) {
  for (const [key, value] of Object.entries(parseEnv(readFileSync(file, 'utf8')))) {
    if (process.env[key] === undefined) process.env[key] = value;
  }
}
