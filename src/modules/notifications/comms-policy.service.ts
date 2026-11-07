import { Injectable } from '@nestjs/common';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { SettingsService } from '../settings/settings.service';

export interface QuietHours {
  enabled: boolean;
  startHour: number;
  endHour: number;
}

const IST_OFFSET_MIN = 330;

/** Hour (0-23) and minutes-of-day in IST for an instant. */
export function istClock(d: Date): { hour: number; minuteOfDay: number } {
  const m = (d.getUTCHours() * 60 + d.getUTCMinutes() + IST_OFFSET_MIN) % 1440;
  return { hour: Math.floor(m / 60), minuteOfDay: m };
}

/** True when `at` falls in the quiet window (start may be later than end to span midnight). */
export function inQuietHours(q: QuietHours, at: Date): boolean {
  if (!q.enabled || q.startHour === q.endHour) return false;
  const { hour } = istClock(at);
  return q.startHour < q.endHour
    ? hour >= q.startHour && hour < q.endHour
    : hour >= q.startHour || hour < q.endHour;
}

/** First instant at or after `at` that is outside the quiet window. */
export function endOfQuietHours(q: QuietHours, at: Date): Date {
  if (!inQuietHours(q, at)) return at;
  const { minuteOfDay } = istClock(at);
  const target = q.endHour * 60;
  const wait = (target - minuteOfDay + 1440) % 1440;
  const d = new Date(at.getTime() + wait * 60_000);
  d.setUTCSeconds(0, 0);
  return d;
}

export type OptPurpose = 'TRANSACTIONAL' | 'MARKETING' | 'REMINDERS' | 'CREDIT_ALERTS';
export type OptChannel = 'WHATSAPP' | 'SMS' | 'EMAIL' | 'PUSH' | 'VOICE';

/** Quiet hours, NDNC and channel opt-in checks, shared by the delivery pipeline and the preference API. */
@Injectable()
export class CommsPolicyService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly settings: SettingsService,
  ) {}

  quietHours(): Promise<QuietHours> {
    return this.settings.get<QuietHours>('comms.quiet_hours');
  }

  /** NDNC hook: replace the body with a registry/scrub-service call when one is contracted. */
  async isOnNdnc(phoneBlindIndex: string): Promise<boolean> {
    const list = await this.settings.get<string[]>('comms.ndnc_hashes');
    return list.includes(phoneBlindIndex);
  }

  /** Latest opt-in row for the subject/channel/purpose; active means no later opt-out. */
  async latestOptIn(userId: string, channel: OptChannel, purpose: string) {
    return this.prisma.channelOptIn.findFirst({
      where: { userId, channel, purpose },
      orderBy: { optedInAt: 'desc' },
    });
  }

  async hasActiveOptIn(userId: string, channel: OptChannel, purpose: string): Promise<boolean> {
    const r = await this.latestOptIn(userId, channel, purpose);
    return !!r && r.optedOutAt === null;
  }

  /** True when the recipient explicitly opted OUT of this channel/purpose (SMS/email default to allowed). */
  async hasExplicitOptOut(userId: string, channel: OptChannel, purpose: string): Promise<boolean> {
    const r = await this.latestOptIn(userId, channel, purpose);
    return !!r && r.optedOutAt !== null;
  }
}
