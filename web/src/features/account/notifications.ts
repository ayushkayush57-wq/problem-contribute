import type { Channel, NotifCategory, NotifPref } from './types';

export const CHANNELS: Channel[] = ['EMAIL', 'SMS', 'WHATSAPP'];
export const CATEGORIES: NotifCategory[] = ['TRANSACTIONAL', 'MARKETING'];

/** The API only returns rows that were explicitly set; an absent row means "enabled". Always yields all 3x2 combinations. */
export function mergeNotificationDefaults(rows: ReadonlyArray<Partial<NotifPref> & { channel?: string; category?: string }>): NotifPref[] {
  const set = new Map<string, boolean>();
  for (const r of rows) if (r.channel && r.category && typeof r.enabled === 'boolean') set.set(`${r.channel}:${r.category}`, r.enabled);
  return CHANNELS.flatMap((channel) => CATEGORIES.map((category) => ({ channel, category, enabled: set.get(`${channel}:${category}`) ?? true })));
}
