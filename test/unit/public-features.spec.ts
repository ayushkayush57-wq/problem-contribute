import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SETTINGS } from '../../src/modules/settings/settings.registry';
import { FEATURE_KEYS, PUBLIC_FEATURES } from '../../src/modules/public-features/registry';
import { EVENT_NAMES } from '../../src/modules/product-analytics/taxonomy';

describe('public features registry', () => {
  it('has unique keys', () => {
    expect(new Set(FEATURE_KEYS).size).toBe(FEATURE_KEYS.length);
  });

  it('only names analytics events that exist in the taxonomy', () => {
    for (const f of PUBLIC_FEATURES)
      if (f.event) expect(EVENT_NAMES as readonly string[]).toContain(f.event);
  });

  it('accepts exactly the registered keys in the features.disabled setting', () => {
    const schema = SETTINGS['features.disabled']!.schema;
    expect(schema.safeParse(FEATURE_KEYS).success).toBe(true);
    expect(schema.safeParse(['not-a-feature']).success).toBe(false);
  });

  it('matches the frontend path table key for key', () => {
    const src = readFileSync(join(__dirname, '../../web/src/features/public/features.ts'), 'utf8');
    const keys = [...src.matchAll(/key: '([a-z_]+)'/g)].map((m) => m[1]);
    expect(keys.sort()).toEqual([...FEATURE_KEYS].sort());
  });
});
