import { describe, expect, it } from 'vitest';
import { mergeNotificationDefaults } from './notifications';

describe('mergeNotificationDefaults', () => {
  it('defaults all six combinations to enabled when nothing is stored', () => {
    const m = mergeNotificationDefaults([]);
    expect(m).toHaveLength(6);
    expect(m.every((x) => x.enabled)).toBe(true);
  });
  it('applies explicit rows, ignores SECURITY/unknown and malformed rows', () => {
    const m = mergeNotificationDefaults([
      { channel: 'SMS', category: 'MARKETING', enabled: false },
      { channel: 'EMAIL', category: 'SECURITY' as never, enabled: false },
      { channel: 'WHATSAPP', category: 'TRANSACTIONAL' },
    ] as Parameters<typeof mergeNotificationDefaults>[0]);
    expect(m.find((x) => x.channel === 'SMS' && x.category === 'MARKETING')?.enabled).toBe(false);
    expect(m.filter((x) => !x.enabled)).toHaveLength(1);
    expect(m).toHaveLength(6);
  });
});
