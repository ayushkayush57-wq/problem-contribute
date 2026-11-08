import {
  BadRequestException,
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PiiService } from '../../common/crypto/pii.service';
import { publicId } from '../../common/utils/ids';
import {
  CustomerPolicyStatus,
  OptInChannel,
  Prisma,
  PremiumFrequency,
  PolicyType,
  ReminderKind,
} from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { claimGuideFor } from './claim-guides';
import {
  DEFAULT_CHANNELS,
  DEFAULT_LEAD_DAYS,
  daysBetween,
  dateOnly,
  istDate,
  isMuteKey,
  muteKey,
  REMINDER_KINDS,
  ReminderKindName,
} from './reminder.rules';

export const LOAN_TYPES = ['PERSONAL', 'HOME', 'CAR', 'EDUCATION', 'BUSINESS', 'GOLD', 'OTHER'];

const SOURCE_LABEL = {
  MANUAL: 'Added by you',
  PLATFORM: 'Bought through Fincaploan (policy details added by you)',
} as const;

const toDate = (s: string) => new Date(`${s}T00:00:00Z`);
const big = (s?: string | null) => (s === undefined || s === null || s === '' ? null : BigInt(s));
const normRef = (s: string) => s.replace(/[\s-]/g, '').toUpperCase();

export interface PolicyInput {
  insurerName: string;
  type: PolicyType;
  policyNumber: string;
  startDate: string;
  endDate: string;
  sumAssuredMinor?: string;
  premiumMinor?: string;
  premiumFrequency?: PremiumFrequency;
  nextPremiumDue?: string;
  status?: CustomerPolicyStatus;
  /** Public id of one of the customer's applications that reached POLICY_ISSUED. */
  applicationId?: string;
  /** Public id of one of the customer's vault documents. */
  vaultDocumentId?: string;
}
export interface LoanInput {
  lenderName: string;
  loanType: string;
  accountRef?: string;
  principalMinor?: string;
  outstandingMinor?: string;
  emiMinor: string;
  interestRateBps?: number;
  emiDay: number;
  tenureEndDate?: string;
  status?: CustomerPolicyStatus;
}

type PolicyRow = Prisma.CustomerPolicyGetPayload<{
  include: { partner: true; application: { select: { publicId: true; reference: true } } };
}>;

@Injectable()
export class LockerService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pii: PiiService,
  ) {}

  async customerOf(userId: string) {
    const c = await this.prisma.customer.findUnique({ where: { userId } });
    if (!c || c.anonymizedAt) throw new NotFoundException();
    return c;
  }

  // ───────────── policies ─────────────
  private policyView(p: PolicyRow, muted: boolean, detail = false) {
    const today = istDate(new Date());
    const end = dateOnly(p.endDate);
    const partner = p.partner;
    const contact =
      partner && (partner.customerCarePhone || partner.customerCareEmail || partner.customerCareUrl)
        ? {
            insurer: partner.displayName,
            phone: partner.customerCarePhone,
            email: partner.customerCareEmail,
            url: partner.customerCareUrl,
          }
        : null;
    return {
      id: p.publicId,
      insurerName: p.insurerName,
      type: p.type,
      policyNumberMasked: `****${p.policyNumberLast4}`,
      ...(detail ? { policyNumber: this.pii.decrypt(p.policyNumberEncrypted) } : {}),
      startDate: dateOnly(p.startDate),
      endDate: end,
      daysToRenewal: daysBetween(today, end),
      sumAssuredMinor: p.sumAssuredMinor?.toString() ?? null,
      premiumMinor: p.premiumMinor?.toString() ?? null,
      premiumFrequency: p.premiumFrequency,
      nextPremiumDue: p.nextPremiumDue ? dateOnly(p.nextPremiumDue) : null,
      status: p.status,
      source: p.source,
      sourceLabel: SOURCE_LABEL[p.source],
      application: p.application
        ? { id: p.application.publicId, reference: p.application.reference }
        : null,
      insurerContact: contact,
      remindersMuted: muted,
      createdAt: p.createdAt,
      ...(detail ? { claimGuide: claimGuideFor(p.type) } : {}),
    };
  }

  private async mutedSet(customerId: string): Promise<Set<string>> {
    const rows = await this.prisma.reminder.findMany({
      where: { customerId, dedupeKey: { startsWith: 'MUTE:' } },
      select: { dedupeKey: true },
    });
    return new Set(rows.map((r) => r.dedupeKey));
  }

  private isPolicyMuted(muted: Set<string>, id: string) {
    return muted.has(muteKey('POLICY_RENEWAL', id)) && muted.has(muteKey('PREMIUM_DUE', id));
  }

  async listPolicies(customerId: string) {
    const rows = await this.prisma.customerPolicy.findMany({
      where: { customerId, deletedAt: null },
      include: { partner: true, application: { select: { publicId: true, reference: true } } },
      orderBy: [{ endDate: 'asc' }],
      take: 200,
    });
    const muted = await this.mutedSet(customerId);
    return rows.map((p) => this.policyView(p, this.isPolicyMuted(muted, p.id)));
  }

  private async loadPolicy(customerId: string, publicIdValue: string) {
    const p = await this.prisma.customerPolicy.findFirst({
      where: { publicId: publicIdValue, customerId, deletedAt: null },
      include: { partner: true, application: { select: { publicId: true, reference: true } } },
    });
    if (!p) throw new NotFoundException();
    return p;
  }

  async getPolicy(customerId: string, id: string) {
    const p = await this.loadPolicy(customerId, id);
    const muted = await this.mutedSet(customerId);
    return this.policyView(p, this.isPolicyMuted(muted, p.id), true);
  }

  /** Applications that reached POLICY_ISSUED but are not in the locker yet. We do not know the policy number or term. */
  async suggestions(customerId: string) {
    const apps = await this.prisma.application.findMany({
      where: {
        customerId,
        status: 'POLICY_ISSUED',
        NOT: { id: { in: await this.linkedApplicationIds(customerId) } },
      },
      orderBy: { updatedAt: 'desc' },
      take: 20,
    });
    const [partners, products] = await Promise.all([
      this.prisma.partner.findMany({
        where: { id: { in: apps.map((a) => a.partnerId) } },
        select: { id: true, displayName: true },
      }),
      this.prisma.product.findMany({
        where: { id: { in: apps.map((a) => a.productId) } },
        select: { id: true, name: true },
      }),
    ]);
    const pm = new Map(partners.map((p) => [p.id, p.displayName]));
    const prm = new Map(products.map((p) => [p.id, p.name]));
    return apps.map((a) => ({
      applicationId: a.publicId,
      reference: a.reference,
      insurerName: pm.get(a.partnerId) ?? null,
      productName: prm.get(a.productId) ?? null,
      note: 'The insurer’s policy number and dates are not shared with us. Add them yourself to track renewals.',
    }));
  }

  private async linkedApplicationIds(customerId: string): Promise<string[]> {
    const rows = await this.prisma.customerPolicy.findMany({
      where: { customerId, deletedAt: null, applicationId: { not: null } },
      select: { applicationId: true },
    });
    return rows.map((r) => r.applicationId!);
  }

  private async resolveLinks(
    customerId: string,
    i: Pick<PolicyInput, 'applicationId' | 'vaultDocumentId' | 'insurerName'>,
  ) {
    let application: { id: string; partnerId: string; productId: string } | null = null;
    if (i.applicationId) {
      const a = await this.prisma.application.findFirst({
        where: { publicId: i.applicationId, customerId, status: 'POLICY_ISSUED' },
        select: { id: true, partnerId: true, productId: true },
      });
      if (!a) throw new NotFoundException('Application not found or no policy was issued for it');
      application = a;
    }
    let vaultDocumentId: string | null = null;
    if (i.vaultDocumentId) {
      const d = await this.prisma.customerVaultDocument.findFirst({
        where: { publicId: i.vaultDocumentId, customerId, deletedAt: null },
        select: { id: true },
      });
      if (!d) throw new NotFoundException('Vault document not found');
      vaultDocumentId = d.id;
    }
    // Contact details come from partner data only when the policy is demonstrably that partner's (application link)
    // or the typed insurer name equals an approved partner's display name exactly.
    let partnerId = application?.partnerId ?? null;
    if (!partnerId) {
      const p = await this.prisma.partner.findFirst({
        where: {
          status: 'APPROVED',
          type: 'INSURER',
          displayName: { equals: i.insurerName.trim(), mode: 'insensitive' },
        },
        select: { id: true },
      });
      partnerId = p?.id ?? null;
    }
    return { application, vaultDocumentId, partnerId };
  }

  async createPolicy(customerId: string, i: PolicyInput) {
    this.checkPolicyDates(i.startDate, i.endDate);
    const norm = normRef(i.policyNumber);
    const hash = this.pii.blindIndex(`policy:${norm}`);
    const links = await this.resolveLinks(customerId, i);
    const data = {
      insurerName: i.insurerName.trim(),
      type: i.type,
      policyNumberEncrypted: this.pii.encrypt(norm),
      policyNumberHash: hash,
      policyNumberLast4: norm.slice(-4),
      startDate: toDate(i.startDate),
      endDate: toDate(i.endDate),
      sumAssuredMinor: big(i.sumAssuredMinor),
      premiumMinor: big(i.premiumMinor),
      premiumFrequency: i.premiumFrequency ?? null,
      nextPremiumDue: i.nextPremiumDue ? toDate(i.nextPremiumDue) : null,
      status: i.status ?? ('ACTIVE' as const),
      source: links.application ? ('PLATFORM' as const) : ('MANUAL' as const),
      partnerId: links.partnerId,
      productId: links.application?.productId ?? null,
      applicationId: links.application?.id ?? null,
      vaultDocumentId: links.vaultDocumentId,
    };
    const existing = await this.prisma.customerPolicy.findUnique({
      where: { customerId_policyNumberHash: { customerId, policyNumberHash: hash } },
    });
    if (existing && !existing.deletedAt)
      throw new ConflictException('A policy with this number is already in your locker');
    const row = existing
      ? await this.prisma.customerPolicy.update({
          where: { id: existing.id },
          data: { ...data, deletedAt: null },
        })
      : await this.prisma.customerPolicy.create({
          data: { ...data, publicId: publicId('pol'), customerId },
        });
    return this.getPolicy(customerId, row.publicId);
  }

  private checkPolicyDates(start: string, end: string) {
    if (end < start) throw new BadRequestException('The end date cannot be before the start date');
  }

  async updatePolicy(customerId: string, id: string, i: Partial<PolicyInput>) {
    const p = await this.loadPolicy(customerId, id);
    const start = i.startDate ?? dateOnly(p.startDate);
    const end = i.endDate ?? dateOnly(p.endDate);
    this.checkPolicyDates(start, end);
    const data: Prisma.CustomerPolicyUncheckedUpdateInput = {};
    if (i.insurerName !== undefined) data.insurerName = i.insurerName.trim();
    if (i.type !== undefined) data.type = i.type;
    if (i.startDate !== undefined) data.startDate = toDate(i.startDate);
    if (i.endDate !== undefined) data.endDate = toDate(i.endDate);
    if (i.sumAssuredMinor !== undefined) data.sumAssuredMinor = big(i.sumAssuredMinor);
    if (i.premiumMinor !== undefined) data.premiumMinor = big(i.premiumMinor);
    if (i.premiumFrequency !== undefined) data.premiumFrequency = i.premiumFrequency;
    if (i.nextPremiumDue !== undefined) data.nextPremiumDue = toDate(i.nextPremiumDue);
    if (i.status !== undefined) data.status = i.status;
    if (i.vaultDocumentId !== undefined) {
      data.vaultDocumentId = (
        await this.resolveLinks(customerId, {
          insurerName: p.insurerName,
          vaultDocumentId: i.vaultDocumentId,
        })
      ).vaultDocumentId;
    }
    if (i.policyNumber !== undefined) {
      const norm = normRef(i.policyNumber);
      data.policyNumberEncrypted = this.pii.encrypt(norm);
      data.policyNumberHash = this.pii.blindIndex(`policy:${norm}`);
      data.policyNumberLast4 = norm.slice(-4);
    }
    try {
      await this.prisma.customerPolicy.update({ where: { id: p.id }, data });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
        throw new ConflictException('A policy with this number is already in your locker');
      throw e;
    }
    if (data.status && data.status !== 'ACTIVE') await this.cancelPending({ policyId: p.id });
    return this.getPolicy(customerId, id);
  }

  async deletePolicy(customerId: string, id: string) {
    const p = await this.loadPolicy(customerId, id);
    await this.prisma.customerPolicy.update({
      where: { id: p.id },
      data: { deletedAt: new Date() },
    });
    await this.cancelPending({ policyId: p.id });
  }

  private async cancelPending(where: { policyId?: string; loanId?: string }) {
    // Unsent rows are deleted (not cancelled) so the next generation run can recreate them for the new dates.
    await this.prisma.reminder.deleteMany({ where: { ...where, status: 'PENDING' } });
  }

  // ───────────── loans ─────────────
  private loanView(
    l: Prisma.CustomerLoanGetPayload<{ include: { partner: true } }>,
    muted: boolean,
  ) {
    const contact =
      l.partner &&
      (l.partner.customerCarePhone || l.partner.customerCareEmail || l.partner.customerCareUrl)
        ? {
            lender: l.partner.displayName,
            phone: l.partner.customerCarePhone,
            email: l.partner.customerCareEmail,
            url: l.partner.customerCareUrl,
          }
        : null;
    return {
      id: l.publicId,
      lenderName: l.lenderName,
      loanType: l.loanType,
      accountRefMasked: l.accountRefLast4 ? `****${l.accountRefLast4}` : null,
      principalMinor: l.principalMinor?.toString() ?? null,
      outstandingMinor: l.outstandingMinor?.toString() ?? null,
      emiMinor: l.emiMinor.toString(),
      interestRateBps: l.interestRateBps,
      emiDay: l.emiDay,
      tenureEndDate: l.tenureEndDate ? dateOnly(l.tenureEndDate) : null,
      status: l.status,
      source: l.source,
      sourceLabel: 'Added by you',
      lenderContact: contact,
      remindersMuted: muted,
      createdAt: l.createdAt,
    };
  }

  async listLoans(customerId: string) {
    const rows = await this.prisma.customerLoan.findMany({
      where: { customerId, deletedAt: null },
      include: { partner: true },
      orderBy: { emiDay: 'asc' },
      take: 200,
    });
    const muted = await this.mutedSet(customerId);
    return rows.map((l) => this.loanView(l, muted.has(muteKey('EMI_DUE', l.id))));
  }

  private async loadLoan(customerId: string, id: string) {
    const l = await this.prisma.customerLoan.findFirst({
      where: { publicId: id, customerId, deletedAt: null },
      include: { partner: true },
    });
    if (!l) throw new NotFoundException();
    return l;
  }

  async getLoan(customerId: string, id: string) {
    const l = await this.loadLoan(customerId, id);
    return this.loanView(l, (await this.mutedSet(customerId)).has(muteKey('EMI_DUE', l.id)));
  }

  private async partnerByName(name: string) {
    return this.prisma.partner.findFirst({
      where: { status: 'APPROVED', displayName: { equals: name.trim(), mode: 'insensitive' } },
      select: { id: true },
    });
  }

  async createLoan(customerId: string, i: LoanInput) {
    const norm = i.accountRef ? normRef(i.accountRef) : null;
    const hash = norm ? this.pii.blindIndex(`loan:${norm}`) : null;
    const partner = await this.partnerByName(i.lenderName);
    const data = {
      lenderName: i.lenderName.trim(),
      loanType: i.loanType,
      accountRefEncrypted: norm ? this.pii.encrypt(norm) : null,
      accountRefHash: hash,
      accountRefLast4: norm ? norm.slice(-4) : null,
      principalMinor: big(i.principalMinor),
      outstandingMinor: big(i.outstandingMinor),
      emiMinor: BigInt(i.emiMinor),
      interestRateBps: i.interestRateBps ?? null,
      emiDay: i.emiDay,
      tenureEndDate: i.tenureEndDate ? toDate(i.tenureEndDate) : null,
      status: i.status ?? ('ACTIVE' as const),
      source: 'MANUAL' as const,
      partnerId: partner?.id ?? null,
    };
    if (hash) {
      const existing = await this.prisma.customerLoan.findUnique({
        where: { customerId_accountRefHash: { customerId, accountRefHash: hash } },
      });
      if (existing && !existing.deletedAt)
        throw new ConflictException('A loan with this account reference is already tracked');
      if (existing) {
        const r = await this.prisma.customerLoan.update({
          where: { id: existing.id },
          data: { ...data, deletedAt: null },
        });
        return this.getLoan(customerId, r.publicId);
      }
    }
    const row = await this.prisma.customerLoan.create({
      data: { ...data, publicId: publicId('loan'), customerId },
    });
    return this.getLoan(customerId, row.publicId);
  }

  async updateLoan(customerId: string, id: string, i: Partial<LoanInput>) {
    const l = await this.loadLoan(customerId, id);
    const data: Prisma.CustomerLoanUncheckedUpdateInput = {};
    if (i.lenderName !== undefined) data.lenderName = i.lenderName.trim();
    if (i.loanType !== undefined) data.loanType = i.loanType;
    if (i.principalMinor !== undefined) data.principalMinor = big(i.principalMinor);
    if (i.outstandingMinor !== undefined) data.outstandingMinor = big(i.outstandingMinor);
    if (i.emiMinor !== undefined) data.emiMinor = BigInt(i.emiMinor);
    if (i.interestRateBps !== undefined) data.interestRateBps = i.interestRateBps;
    if (i.emiDay !== undefined) data.emiDay = i.emiDay;
    if (i.tenureEndDate !== undefined) data.tenureEndDate = toDate(i.tenureEndDate);
    if (i.status !== undefined) data.status = i.status;
    if (i.accountRef !== undefined) {
      const norm = normRef(i.accountRef);
      data.accountRefEncrypted = this.pii.encrypt(norm);
      data.accountRefHash = this.pii.blindIndex(`loan:${norm}`);
      data.accountRefLast4 = norm.slice(-4);
    }
    try {
      await this.prisma.customerLoan.update({ where: { id: l.id }, data });
    } catch (e) {
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
        throw new ConflictException('A loan with this account reference is already tracked');
      throw e;
    }
    // A changed EMI day or end date makes already generated rows stale; the dispatcher also re-validates, this is tidy-up.
    if (
      i.emiDay !== undefined ||
      i.tenureEndDate !== undefined ||
      (i.status && i.status !== 'ACTIVE')
    )
      await this.cancelPending({ loanId: l.id });
    return this.getLoan(customerId, id);
  }

  async deleteLoan(customerId: string, id: string) {
    const l = await this.loadLoan(customerId, id);
    await this.prisma.customerLoan.update({ where: { id: l.id }, data: { deletedAt: new Date() } });
    await this.cancelPending({ loanId: l.id });
  }

  // ───────────── reminder preferences ─────────────
  async rules(customerId: string) {
    const rows = await this.prisma.reminderRule.findMany({ where: { customerId } });
    const by = new Map(rows.map((r) => [r.kind, r]));
    return REMINDER_KINDS.map((kind) => {
      const r = by.get(kind);
      return {
        kind,
        leadDays: r ? r.leadDays : DEFAULT_LEAD_DAYS[kind],
        channels: r && r.channels.length ? r.channels : DEFAULT_CHANNELS,
        active: r ? r.active : true,
        isDefault: !r,
      };
    });
  }

  async setRule(
    customerId: string,
    kind: ReminderKindName,
    i: { leadDays?: number[]; channels?: OptInChannel[]; active?: boolean },
  ) {
    const leadDays = i.leadDays ? [...new Set(i.leadDays)].sort((a, b) => b - a) : undefined;
    await this.prisma.reminderRule.upsert({
      where: { customerId_kind: { customerId, kind } },
      create: {
        customerId,
        kind,
        leadDays: leadDays ?? DEFAULT_LEAD_DAYS[kind],
        channels: i.channels ?? [],
        active: i.active ?? true,
      },
      update: {
        ...(leadDays ? { leadDays } : {}),
        ...(i.channels ? { channels: i.channels } : {}),
        ...(i.active !== undefined ? { active: i.active } : {}),
      },
    });
    // Pending rows generated under the old preference are replaced by the next generation run.
    await this.prisma.reminder.deleteMany({
      where: { customerId, kind: kind as ReminderKind, status: 'PENDING' },
    });
    return this.rules(customerId);
  }

  // ───────────── mute & listing ─────────────
  async setMute(
    customerId: string,
    subjectType: 'policy' | 'loan' | 'vault_document',
    subjectPublicId: string,
    muted: boolean,
  ) {
    let kinds: ReminderKindName[];
    const subject: { policyId?: string; loanId?: string; vaultDocumentId?: string } = {};
    let id: string;
    if (subjectType === 'policy') {
      id = (await this.loadPolicy(customerId, subjectPublicId)).id;
      subject.policyId = id;
      kinds = ['POLICY_RENEWAL', 'PREMIUM_DUE'];
    } else if (subjectType === 'loan') {
      id = (await this.loadLoan(customerId, subjectPublicId)).id;
      subject.loanId = id;
      kinds = ['EMI_DUE'];
    } else {
      const d = await this.prisma.customerVaultDocument.findFirst({
        where: { publicId: subjectPublicId, customerId, deletedAt: null },
        select: { id: true },
      });
      if (!d) throw new NotFoundException();
      id = d.id;
      subject.vaultDocumentId = id;
      kinds = ['DOC_EXPIRY'];
    }
    for (const kind of kinds) {
      const key = muteKey(kind, id);
      if (muted) {
        await this.prisma.reminder.upsert({
          where: { dedupeKey: key },
          update: {},
          create: {
            customerId,
            kind: kind as ReminderKind,
            ...subject,
            channel: 'SMS',
            dueAt: new Date(),
            notifyAt: new Date(),
            status: 'CANCELLED',
            lastError: 'muted by customer',
            dedupeKey: key,
          },
        });
        await this.prisma.reminder.updateMany({
          where: { customerId, ...subject, kind: kind as ReminderKind, status: 'PENDING' },
          data: { status: 'CANCELLED', lastError: 'muted by customer' },
        });
      } else {
        await this.prisma.reminder.deleteMany({ where: { dedupeKey: key, customerId } });
      }
    }
    return { muted };
  }

  async upcoming(customerId: string) {
    const rows = await this.prisma.reminder.findMany({
      where: {
        customerId,
        NOT: { dedupeKey: { startsWith: 'MUTE:' } },
        OR: [
          { status: 'PENDING' },
          {
            status: { in: ['SENT', 'SKIPPED', 'FAILED'] },
            updatedAt: { gt: new Date(Date.now() - 30 * 86_400_000) },
          },
        ],
      },
      orderBy: [{ notifyAt: 'asc' }],
      take: 100,
    });
    const policyIds = [...new Set(rows.map((r) => r.policyId).filter((x): x is string => !!x))];
    const loanIds = [...new Set(rows.map((r) => r.loanId).filter((x): x is string => !!x))];
    const [pols, loans] = await Promise.all([
      this.prisma.customerPolicy.findMany({
        where: { id: { in: policyIds } },
        select: { id: true, publicId: true, insurerName: true },
      }),
      this.prisma.customerLoan.findMany({
        where: { id: { in: loanIds } },
        select: { id: true, publicId: true, lenderName: true },
      }),
    ]);
    const pm = new Map(pols.map((p) => [p.id, p]));
    const lm = new Map(loans.map((l) => [l.id, l]));
    return rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      channel: r.channel,
      status: r.status,
      dueDate: istDate(r.dueAt),
      notifyAt: r.notifyAt,
      sentAt: r.sentAt,
      note: r.status === 'SKIPPED' || r.status === 'FAILED' ? (r.lastError ?? null) : null,
      marketing: r.dedupeKey.endsWith(':OFFER'),
      subject: r.policyId
        ? {
            type: 'policy',
            id: pm.get(r.policyId)?.publicId ?? null,
            label: pm.get(r.policyId)?.insurerName ?? null,
          }
        : r.loanId
          ? {
              type: 'loan',
              id: lm.get(r.loanId)?.publicId ?? null,
              label: lm.get(r.loanId)?.lenderName ?? null,
            }
          : { type: 'vault_document', id: null, label: 'Saved document' },
    }));
  }

  async cancelReminder(customerId: string, id: string) {
    const r = await this.prisma.reminder.findFirst({ where: { id, customerId } });
    if (!r || isMuteKey(r.dedupeKey)) throw new NotFoundException();
    if (r.status !== 'PENDING')
      throw new ConflictException('This reminder has already been processed');
    await this.prisma.reminder.update({
      where: { id },
      data: { status: 'CANCELLED', lastError: 'skipped by customer' },
    });
  }
}
