import { ConflictException, Injectable, NotFoundException } from '@nestjs/common';
import { randomInt } from 'node:crypto';
import { APP_ENV } from '../../config/config.module';
import { Env } from '../../config/env';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { Inject } from '@nestjs/common';

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const CODE_RE = /^FIN[A-HJ-NP-Z2-9]{6}$/;
const APPLY_WINDOW_DAYS = 14;

export const REWARD_NOTE =
  'Referral rewards are not paid out yet. This page only tracks the status of invitations; any reward needs a decision from finance and legal (amounts, tax treatment, eligibility) before it can be offered.';

const newCode = (): string =>
  'FIN' + Array.from({ length: 6 }, () => ALPHABET[randomInt(ALPHABET.length)]!).join('');

/**
 * Referral tracking only. A customer's shareable code lives on a "master" row (no referred customer); each person who
 * applies it gets their own row coded `<master>~<their public id>` (the schema keeps one referred customer per row).
 * No money moves: rewardMinor stays null and no payout path exists.
 */
@Injectable()
export class ReferralsService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  private async customer(userId: string) {
    const c = await this.prisma.customer.findUnique({ where: { userId } });
    if (!c || c.anonymizedAt) throw new NotFoundException();
    return c;
  }

  private async master(customerId: string) {
    const existing = await this.prisma.referral.findFirst({
      where: {
        referrerCustomerId: customerId,
        referredCustomerId: null,
        NOT: { code: { contains: '~' } },
      },
    });
    if (existing) return existing;
    for (let i = 0; i < 5; i++) {
      try {
        return await this.prisma.referral.create({
          data: { referrerCustomerId: customerId, code: newCode() },
        });
      } catch {
        /* code collision: retry */
      }
    }
    throw new ConflictException('Could not allocate a referral code');
  }

  async mine(userId: string) {
    const c = await this.customer(userId);
    const m = await this.master(c.id);
    const rows = await this.prisma.referral.findMany({
      where: { referrerCustomerId: c.id, referredCustomerId: { not: null } },
      orderBy: { createdAt: 'desc' },
      select: { status: true, createdAt: true, rewardMinor: true },
    });
    const count = (s: string) => rows.filter((r) => r.status === s).length;
    const referredBy = await this.prisma.referral.findFirst({
      where: { referredCustomerId: c.id },
      select: { id: true },
    });
    return {
      code: m.code,
      shareUrl: `${this.env.PUBLIC_BASE_URL.replace(/\/$/, '')}/login?ref=${m.code}`,
      alreadyReferred: !!referredBy,
      stats: {
        signedUp: count('SIGNED_UP'),
        qualified: count('QUALIFIED'),
        rewarded: count('REWARDED'),
        rejected: count('REJECTED'),
      },
      rewards: {
        enabled: false,
        note: REWARD_NOTE,
        ledger: rows.map((r) => ({ status: r.status, at: r.createdAt, amount: null })),
      },
    };
  }

  /** Applies a friend's code. One referrer per customer, not self, only shortly after sign-up. */
  async apply(userId: string, rawCode: string): Promise<void> {
    const code = rawCode.trim().toUpperCase();
    if (!CODE_RE.test(code)) throw new NotFoundException('Unknown referral code');
    const c = await this.customer(userId);
    const m = await this.prisma.referral.findUnique({ where: { code } });
    if (!m || m.referredCustomerId) throw new NotFoundException('Unknown referral code');
    if (m.referrerCustomerId === c.id) throw new ConflictException('You cannot use your own code');
    if (Date.now() - c.createdAt.getTime() > APPLY_WINDOW_DAYS * 86_400_000)
      throw new ConflictException('Referral codes can only be applied shortly after sign-up');
    const had = await this.prisma.referral.findFirst({ where: { referredCustomerId: c.id } });
    if (had) throw new ConflictException('A referral code has already been applied');
    await this.prisma.referral.create({
      data: {
        referrerCustomerId: m.referrerCustomerId,
        referredCustomerId: c.id,
        code: `${code}~${c.publicId}`,
        status: 'SIGNED_UP',
      },
    });
  }

  /** Best-effort at OTP sign-up: a bad code must never block login. */
  async applyAtSignup(userId: string, code: string): Promise<void> {
    try {
      await this.apply(userId, code);
    } catch {
      /* ignored on purpose */
    }
  }
}
