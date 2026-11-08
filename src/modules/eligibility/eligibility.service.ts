import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash, randomUUID, timingSafeEqual } from 'node:crypto';
import { PiiService } from '../../common/crypto/pii.service';
import { publicId } from '../../common/utils/ids';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AuditService } from '../audit/audit.service';
import { ConsentService } from '../consent/consent.service';
import { CatalogQueries } from '../products/catalog.public';
import { SettingsService } from '../settings/settings.service';
import { ruleFromColumns } from './engine/checks';
import { Assessment, ENGINE_VERSION, evaluateAll } from './engine/evaluate';
import {
  ageBandOf,
  derive,
  incomeBandOf,
  Profile,
  profileSchema,
  requestedAmount,
} from './engine/profile';
import { parseRule } from './engine/rule.schema';
import {
  DEFAULT_FOIR_BPS,
  DEFAULT_WEIGHTS,
  EngineConfig,
  LoanTerms,
  ProductInput,
  RankWeights,
} from './engine/types';
import { OfferView, toOfferView } from './eligibility.view';

export const ELIGIBILITY_PURPOSE = 'ELIGIBILITY_PROCESSING';
export const SHARING_PURPOSE = 'PARTNER_SHARING';

/**
 * Extension point for the credit module. A provider returns a bureau-verified score for a customer who has an active
 * CREDIT_BUREAU_SOFTPULL consent; the eligibility service never asks for, stores or forwards a PAN itself.
 * Provide it with `{ provide: ELIGIBILITY_CREDIT_SIGNAL, useClass: ... }`; when absent only self-declared scores are used.
 */
export const ELIGIBILITY_CREDIT_SIGNAL = Symbol('ELIGIBILITY_CREDIT_SIGNAL');
export interface CreditSignal {
  score: number;
  /** the credit_consents row that authorised the pull */
  creditConsentId: string;
}
export interface CreditSignalProvider {
  signalFor(customerId: string): Promise<CreditSignal | null>;
}

export interface ConsentInput {
  purpose: string;
  version: number;
  granted: boolean;
}
interface Ctx {
  ip?: string;
  userAgent?: string;
  requestId?: string;
}

/** What is stored (encrypted) with every request so the decision can be shown again and replayed exactly. */
export interface StoredRequest {
  v: 1;
  profile: Profile;
  engine: { version: number; at: string; config: EngineConfig };
  products: ProductInput[];
  results: OfferView[];
}

export interface ResultView {
  id: string;
  category: string;
  status: string;
  saved: boolean;
  expiresAt: Date;
  createdAt: Date;
  evaluatedAt: string;
  profile: Omit<Profile, 'name'> & { name?: string };
  sponsored: OfferView[];
  offers: OfferView[];
  ineligible: OfferView[];
  meta: {
    productsEvaluated: number;
    ranking: { weights: RankWeights; formula: string };
    disclaimer: string;
  };
}

const FORMULA =
  'score = round((fit*wFit + rate*wRate + cost*wCost + speed*wSpeed + features*wFeatures) / sum(w)); each component is 0-100. Sponsored products never change a verdict or score.';
const DISCLAIMER =
  "Indicative only. Not an offer or a sanction. Amount, rate and fees are estimates from the information you provided and the lender's published terms; the lender decides after its own assessment.";

type ProductRow = Prisma.ProductGetPayload<{
  include: {
    loan: true;
    partner: { select: { publicId: true; displayName: true } };
    loanFees: true;
    rateSlabs: true;
    eligibilityRules: true;
  };
}>;

const num = (b: bigint | null | undefined): number | null =>
  b === null || b === undefined
    ? null
    : Number(b > BigInt(Number.MAX_SAFE_INTEGER) ? BigInt(Number.MAX_SAFE_INTEGER) : b);

@Injectable()
export class EligibilityService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly pii: PiiService,
    private readonly consent: ConsentService,
    private readonly settings: SettingsService,
    private readonly catalog: CatalogQueries,
    private readonly audit: AuditService,
    @Optional() @Inject(ELIGIBILITY_CREDIT_SIGNAL) private readonly credit?: CreditSignalProvider,
  ) {}

  // ───────── configuration ─────────
  async config(): Promise<EngineConfig> {
    const [weights, foir, slots] = await Promise.all([
      this.settings.get<RankWeights>('eligibility.ranking_weights'),
      this.settings.get<number>('eligibility.default_foir_bps'),
      this.settings.get<number>('eligibility.sponsored_slots'),
    ]);
    return {
      weights: weights ?? DEFAULT_WEIGHTS,
      defaultFoirBps: foir ?? DEFAULT_FOIR_BPS,
      sponsoredSlots: slots ?? 1,
    };
  }

  /** Stateless access token for an anonymous result: HMAC of the public id. Possession of the link is the credential. */
  token(id: string): string {
    return this.pii.blindIndex(`eligibility-access:${id}`);
  }
  private tokenOk(id: string, presented: string | undefined): boolean {
    if (!presented) return false;
    const a = createHash('sha256').update(presented).digest();
    const b = createHash('sha256').update(this.token(id)).digest();
    return timingSafeEqual(a, b);
  }

  // ───────── catalogue → engine inputs ─────────
  private include(now: Date) {
    return {
      loan: true,
      partner: { select: { publicId: true, displayName: true } },
      loanFees: { orderBy: { sortOrder: 'asc' } },
      rateSlabs: {
        where: {
          status: 'ACTIVE',
          effectiveFrom: { lte: now },
          OR: [{ effectiveTo: null }, { effectiveTo: { gt: now } }],
        },
      },
      eligibilityRules: { where: { status: 'ACTIVE' }, orderBy: { version: 'desc' }, take: 1 },
    } satisfies Prisma.ProductInclude;
  }

  /** All published, visible products of a category as pure-engine inputs (reads E1 columns; nulls are tolerated). */
  async loadProducts(categoryId: string, now: Date): Promise<ProductInput[]> {
    const rows = await this.prisma.product.findMany({
      where: { AND: [await this.catalog.visibleWhere(), { categoryId }] },
      include: this.include(now),
      orderBy: [{ sortOrder: 'asc' }, { id: 'asc' }],
      take: 200,
    });
    return rows.map((p) => this.toInput(p));
  }

  private toInput(p: ProductRow): ProductInput {
    {
      const l = p.loan;
      const loan: LoanTerms | null = l
        ? {
            loanType: l.loanType,
            minAmountMinor: num(l.minAmountMinor),
            maxAmountMinor: num(l.maxAmountMinor),
            minRateBps: l.minRateBps,
            maxRateBps: l.maxRateBps,
            minTenureMonths: l.minTenureMonths,
            maxTenureMonths: l.maxTenureMonths,
            processingFeeBpsMin: l.processingFeeBpsMin,
            processingFeeBpsMax: l.processingFeeBpsMax,
            rateType: l.rateType,
            aprMinBps: l.aprMinBps,
            aprMaxBps: l.aprMaxBps,
            minAge: l.minAge,
            maxAge: l.maxAge,
            maxAgeAtMaturity: l.maxAgeAtMaturity,
            employmentTypes: l.employmentTypes,
            minMonthlyIncomeMinor: num(l.minMonthlyIncomeMinor),
            supportedCities: l.supportedCities,
            minWorkExperienceMonths: l.minWorkExperienceMonths,
            minBusinessVintageMonths: l.minBusinessVintageMonths,
            minTurnoverMinor: num(l.minTurnoverMinor),
            minCreditScore: l.minCreditScore,
            minScoreBand: l.minScoreBand,
            employerCategories: l.employerCategories,
            maxLtvBps: l.maxLtvBps,
            instant: l.instant,
            preApprovedAvailable: l.preApprovedAvailable,
            digitalProcess: l.digitalProcess,
            expectedTatHours: l.expectedTatHours,
            disbursalHours: l.disbursalHours,
            prepaymentPolicy: l.prepaymentPolicy,
            foreclosureChargeBps: l.foreclosureChargeBps,
            segmentFlags: l.segmentFlags,
          }
        : null;
      const active = p.eligibilityRules[0];
      const parsed = active ? parseRule(active.rule) : null;
      const useRule = !!active && parsed?.ok === true;
      return {
        productId: p.id,
        slug: p.slug,
        name: p.name,
        lender: { id: p.partner.publicId, name: p.partner.displayName },
        rule: useRule && parsed?.ok ? parsed.rule : ruleFromColumns(loan),
        ruleSource: useRule
          ? { source: 'RULE_VERSION' as const, ruleVersionId: active.id, version: active.version }
          : { source: 'PRODUCT_COLUMNS' as const },
        loan,
        fees: p.loanFees.map((f) => ({
          kind: f.kind,
          label: f.label,
          flatMinor: num(f.flatMinor),
          percentBps: f.percentBps,
          minMinor: num(f.minMinor),
          maxMinor: num(f.maxMinor),
          gstApplicable: f.gstApplicable,
          platformFee: f.platformFee,
        })),
        slabs: p.rateSlabs.map((s) => ({
          id: s.id,
          minScore: s.minScore,
          maxScore: s.maxScore,
          minIncomeMinor: num(s.minIncomeMinor),
          employerCategory: s.employerCategory,
          minLtvBps: s.minLtvBps,
          maxLtvBps: s.maxLtvBps,
          minAmountMinor: num(s.minAmountMinor),
          maxAmountMinor: num(s.maxAmountMinor),
          minTenureMonths: s.minTenureMonths,
          maxTenureMonths: s.maxTenureMonths,
          rateBps: s.rateBps,
          feeBps: s.feeBps,
        })),
        sponsored: !!l?.segmentFlags.includes('SPONSORED'),
        dataSource: p.dataSource,
        lastVerifiedAt: p.lastVerifiedAt?.toISOString() ?? null,
      };
    }
  }

  // ───────── consent ─────────
  /** Validates the submitted consents against the CURRENT texts (fail closed, 409 on drift like leads). */
  private async checkConsents(consents: ConsentInput[], required: string[]) {
    const out: { purpose: string; granted: boolean; versionId: string }[] = [];
    for (const purpose of required) {
      const cur = await this.consent.currentVersion(purpose);
      if (!cur)
        throw new ServiceUnavailableException(`Consent text for ${purpose} is not configured`);
      const given = consents.find((c) => c.purpose === purpose);
      if (!given?.granted)
        throw new BadRequestException(
          purpose === ELIGIBILITY_PURPOSE
            ? 'Consent to process your details is required to check eligibility'
            : `Consent ${purpose} is required`,
        );
      if (given.version !== cur.version)
        throw new ConflictException({
          message: 'Consent text has changed; please review and accept again',
          purpose,
          currentVersion: cur.version,
        });
      out.push({ purpose, granted: true, versionId: cur.id });
    }
    for (const c of consents.filter((x) => !required.includes(x.purpose))) {
      if (c.purpose !== SHARING_PURPOSE)
        throw new BadRequestException(`Unsupported consent purpose ${c.purpose}`);
      const cur = await this.consent.currentVersion(c.purpose);
      if (!cur || cur.version !== c.version)
        throw new ConflictException({
          message: `Consent text for ${c.purpose} is unavailable or has changed`,
          purpose: c.purpose,
          currentVersion: cur?.version,
        });
      out.push({ purpose: c.purpose, granted: c.granted, versionId: cur.id });
    }
    return out;
  }

  parseProfile(raw: unknown): Profile {
    const r = profileSchema.safeParse(raw);
    if (!r.success)
      throw new BadRequestException(
        r.error.issues.map((i) => `${i.path.join('.') || 'profile'}: ${i.message}`),
      );
    const p = r.data;
    const dobAge = derive(p, new Date()).ageYears;
    if (dobAge < 18 || dobAge > 100)
      throw new BadRequestException(['dob: applicant must be at least 18 years old']);
    return p;
  }

  // ───────── evaluate + persist ─────────
  async evaluate(
    rawProfile: unknown,
    consents: ConsentInput[],
    ctx: Ctx,
    opts: { customerId?: string; userId?: string; creditConsentId?: string } = {},
  ): Promise<ResultView & { accessToken: string }> {
    const profile = this.parseProfile(rawProfile);
    const accepted = await this.checkConsents(consents, [ELIGIBILITY_PURPOSE]);

    const category = await this.prisma.productCategory.findFirst({
      where: { key: profile.categoryKey, active: true, vertical: { not: 'INSURANCE' } },
    });
    if (!category) throw new NotFoundException('Category not available');

    // Optional bureau-verified score (credit module extension point). Self-declared scores stay labelled as such.
    let creditConsentId = opts.creditConsentId;
    if (opts.customerId && this.credit) {
      const sig = await this.credit.signalFor(opts.customerId).catch(() => null);
      if (sig) {
        profile.creditScore = sig.score;
        creditConsentId = sig.creditConsentId;
      }
    }

    const now = new Date();
    const cfg = await this.config();
    const products = await this.loadProducts(category.id, now);
    const assessed = evaluateAll(products, profile, cfg, now);

    const id = randomUUID();
    const pub = publicId('elg', 14);
    const offerIds = new Map(assessed.map((a) => [a.product.productId, randomUUID()]));
    const results = assessed.map((a) => toOfferView(a, offerIds.get(a.product.productId)!));
    const stored: StoredRequest = {
      v: 1,
      profile,
      engine: { version: ENGINE_VERSION, at: now.toISOString(), config: cfg },
      products,
      results,
    };
    const d = derive(profile, now);
    const ttlH = await this.settings.get<number>('eligibility.anonymous_ttl_hours');
    const ttlD = await this.settings.get<number>('eligibility.saved_ttl_days');
    const expiresAt = opts.customerId
      ? new Date(now.getTime() + ttlD * 86_400_000)
      : new Date(now.getTime() + ttlH * 3_600_000);

    await this.prisma.$transaction(async (tx) => {
      const recs: string[] = [];
      for (const a of accepted) {
        const rec = await tx.consentRecord.create({
          data: {
            subjectType: 'ELIGIBILITY',
            subjectId: id,
            consentVersionId: a.versionId,
            granted: a.granted,
            channel: 'WEB',
            ip: ctx.ip,
            userAgent: ctx.userAgent,
          },
        });
        if (a.purpose === ELIGIBILITY_PURPOSE) recs.push(rec.id);
      }
      await tx.eligibilityRequest.create({
        data: {
          id,
          publicId: pub,
          customerId: opts.customerId ?? null,
          vertical: category.vertical,
          categoryId: category.id,
          inputsEncrypted: this.pii.encrypt(JSON.stringify(stored)),
          incomeBand: incomeBandOf(d.monthlyIncomeMinor),
          ageBand: ageBandOf(d.ageYears),
          scoreBand: d.scoreBand ?? null,
          cityTier: d.cityTier,
          requestedAmountMinor:
            requestedAmount(profile) !== undefined ? BigInt(requestedAmount(profile)!) : null,
          consentRecordId: recs[0] ?? null,
          creditConsentId: creditConsentId ?? null,
          status: 'COMPLETED',
          expiresAt,
          ip: ctx.ip,
          userAgent: ctx.userAgent,
        },
      });
      if (assessed.length > 0)
        await tx.eligibilityOffer.createMany({
          data: assessed.map((a) => ({
            id: offerIds.get(a.product.productId)!,
            requestId: id,
            productId: a.product.productId,
            status: a.verdict,
            reasons: a.reasons as unknown as Prisma.InputJsonValue,
            indicativeAmountMinor:
              a.calc?.amount.indicativeMinor != null ? BigInt(a.calc.amount.indicativeMinor) : null,
            indicativeRateBps: a.calc?.rate.bps ?? null,
            indicativeAprBps: a.calc?.aprBps ?? null,
            indicativeEmiMinor: a.calc?.emiMinor != null ? BigInt(a.calc.emiMinor) : null,
            tenureMonths: a.calc?.tenureMonths ?? null,
            matchScore: a.verdict === 'NOT_ELIGIBLE' ? null : a.score,
            rank: a.rank,
            sponsored: a.product.sponsored,
            ruleVersionId:
              a.product.ruleSource.source === 'RULE_VERSION'
                ? a.product.ruleSource.ruleVersionId
                : null,
            computedAt: now,
          })),
        });
    });
    const row = await this.prisma.eligibilityRequest.findUniqueOrThrow({ where: { id } });
    return { ...this.compose(row, category.key, stored), accessToken: this.token(pub) };
  }

  private compose(
    row: {
      publicId: string;
      status: string;
      customerId: string | null;
      expiresAt: Date;
      createdAt: Date;
    },
    categoryKey: string,
    s: StoredRequest,
  ): ResultView {
    return {
      id: row.publicId,
      category: categoryKey,
      status: row.status,
      saved: row.customerId !== null,
      expiresAt: row.expiresAt,
      createdAt: row.createdAt,
      evaluatedAt: s.engine.at,
      profile: s.profile,
      sponsored: s.results.filter((o) => o.placement === 'SPONSORED_SLOT'),
      offers: s.results.filter((o) => o.placement === 'ORGANIC'),
      ineligible: s.results.filter((o) => o.placement === 'NOT_ELIGIBLE'),
      meta: {
        productsEvaluated: s.results.length,
        ranking: { weights: s.engine.config.weights, formula: FORMULA },
        disclaimer: DISCLAIMER,
      },
    };
  }

  private open(row: { inputsEncrypted: string }): StoredRequest {
    return JSON.parse(this.pii.decrypt(row.inputsEncrypted)) as StoredRequest;
  }

  // ───────── reads ─────────
  /** Anonymous read with the access token returned at creation. Wrong token or expired: 404, no distinction. */
  async getWithToken(id: string, token: string | undefined): Promise<ResultView> {
    if (!this.tokenOk(id, token)) throw new NotFoundException();
    const row = await this.prisma.eligibilityRequest.findUnique({
      where: { publicId: id },
      include: { category: { select: { key: true } } },
    });
    if (!row || row.expiresAt < new Date()) throw new NotFoundException();
    return this.compose(row, row.category?.key ?? '', this.open(row));
  }

  private async customerOf(userId: string) {
    const c = await this.prisma.customer.findUnique({ where: { userId } });
    if (!c || c.anonymizedAt) throw new NotFoundException();
    return c;
  }

  async getMine(userId: string, id: string): Promise<ResultView> {
    const c = await this.customerOf(userId);
    const row = await this.prisma.eligibilityRequest.findFirst({
      where: { publicId: id, customerId: c.id },
      include: { category: { select: { key: true } } },
    });
    if (!row || row.expiresAt < new Date()) throw new NotFoundException();
    return this.compose(row, row.category?.key ?? '', this.open(row));
  }

  async listMine(userId: string) {
    const c = await this.customerOf(userId);
    const rows = await this.prisma.eligibilityRequest.findMany({
      where: { customerId: c.id, expiresAt: { gt: new Date() } },
      orderBy: { createdAt: 'desc' },
      take: 20,
      include: {
        category: { select: { key: true, name: true } },
        offers: { select: { status: true } },
      },
    });
    return rows.map((r) => ({
      id: r.publicId,
      category: r.category?.key ?? null,
      categoryName: r.category?.name ?? null,
      createdAt: r.createdAt,
      expiresAt: r.expiresAt,
      requestedAmountMinor: r.requestedAmountMinor?.toString() ?? null,
      counts: {
        eligible: r.offers.filter((o) => o.status === 'ELIGIBLE').length,
        maybe: r.offers.filter((o) => o.status === 'MAYBE').length,
        notEligible: r.offers.filter((o) => o.status === 'NOT_ELIGIBLE').length,
      },
    }));
  }

  /** Attach an anonymous result to the signed-in customer (needs the access token and a fresh consent). */
  async claim(
    userId: string,
    id: string,
    token: string | undefined,
    consents: ConsentInput[],
    ctx: Ctx,
  ) {
    const c = await this.customerOf(userId);
    if (!this.tokenOk(id, token)) throw new NotFoundException();
    const accepted = await this.checkConsents(consents, [ELIGIBILITY_PURPOSE]);
    const row = await this.prisma.eligibilityRequest.findUnique({ where: { publicId: id } });
    if (!row || row.expiresAt < new Date() || (row.customerId !== null && row.customerId !== c.id))
      throw new NotFoundException();
    const ttlD = await this.settings.get<number>('eligibility.saved_ttl_days');
    await this.prisma.$transaction(async (tx) => {
      for (const a of accepted)
        await tx.consentRecord.create({
          data: {
            subjectType: 'USER',
            subjectId: userId,
            consentVersionId: a.versionId,
            granted: a.granted,
            channel: 'WEB',
            ip: ctx.ip,
            userAgent: ctx.userAgent,
          },
        });
      await tx.eligibilityRequest.update({
        where: { id: row.id },
        data: { customerId: c.id, expiresAt: new Date(Date.now() + ttlD * 86_400_000) },
      });
    });
    return this.getMine(userId, id);
  }

  // ───────── admin: sandbox and replay ─────────
  /** Evaluate a profile against ONE product using an arbitrary rule document, without persisting anything. */
  async sandbox(args: {
    rule: unknown;
    productId?: string;
    profile: unknown;
  }): Promise<{ offer: OfferView; rule: unknown }> {
    const parsed = parseRule(args.rule);
    if (!parsed.ok) throw new BadRequestException(parsed.errors);
    const profile = this.parseProfile(args.profile);
    const now = new Date();
    const cfg = await this.config();
    let base: ProductInput | undefined;
    if (args.productId) {
      // the sandbox may test unpublished (draft) products too, so no visibility filter here
      const row = await this.prisma.product.findUnique({
        where: { id: args.productId },
        include: this.include(now),
      });
      if (!row) throw new NotFoundException('Product not found');
      base = this.toInput(row);
    }
    const synthetic: ProductInput = {
      productId: base?.productId ?? randomUUID(),
      slug: base?.slug ?? 'sandbox',
      name: base?.name ?? 'Sandbox product',
      lender: base?.lender ?? { id: 'sandbox', name: 'Sandbox' },
      rule: parsed.rule,
      ruleSource: { source: 'PRODUCT_COLUMNS' },
      loan: base?.loan ?? null,
      fees: base?.fees ?? [],
      slabs: base?.slabs ?? [],
      sponsored: false,
      dataSource: base?.dataSource ?? null,
      lastVerifiedAt: base?.lastVerifiedAt ?? null,
    };
    const [a] = evaluateAll([synthetic], profile, cfg, now);
    return { offer: toOfferView(a as Assessment, 'sandbox'), rule: parsed.rule };
  }

  /**
   * Re-runs a stored decision. mode=snapshot uses the frozen product/rule/config snapshot taken at the time (proves the
   * stored result is reproducible and that the rule versions used were not altered); mode=current uses today's catalogue
   * and rules (what would change now). The response carries no applicant data.
   */
  async replay(id: string, mode: 'snapshot' | 'current', actorId: string, ctx: Ctx) {
    const row = await this.prisma.eligibilityRequest.findUnique({
      where: { publicId: id },
      include: { offers: true },
    });
    if (!row) throw new NotFoundException();
    const s = this.open(row);
    const now = mode === 'snapshot' ? new Date(s.engine.at) : new Date();
    const cfg = mode === 'snapshot' ? s.engine.config : await this.config();
    const products =
      mode === 'snapshot'
        ? s.products
        : row.categoryId
          ? await this.loadProducts(row.categoryId, now)
          : [];
    const rerun = evaluateAll(products, s.profile, cfg, now);
    const was = new Map(s.results.map((r) => [r.productSlug, r]));
    const differences: { product: string; field: string; before: unknown; after: unknown }[] = [];
    for (const a of rerun) {
      const b = was.get(a.product.slug);
      const after = {
        verdict: a.verdict,
        rank: a.rank,
        matchScore: a.score,
        emiMinor: a.calc?.emiMinor != null ? String(a.calc.emiMinor) : null,
        rateBps: a.calc?.rate.bps ?? null,
      };
      if (!b) {
        differences.push({
          product: a.product.slug,
          field: 'presence',
          before: null,
          after: after.verdict,
        });
        continue;
      }
      const before = {
        verdict: b.verdict,
        rank: b.rank,
        matchScore: b.matchScore,
        emiMinor: b.emiMinor,
        rateBps: b.rate?.bps ?? null,
      };
      for (const k of Object.keys(after) as (keyof typeof after)[])
        if (JSON.stringify(before[k]) !== JSON.stringify(after[k]))
          differences.push({
            product: a.product.slug,
            field: k,
            before: before[k],
            after: after[k],
          });
    }
    for (const b of s.results)
      if (!rerun.some((a) => a.product.slug === b.productSlug))
        differences.push({
          product: b.productSlug,
          field: 'presence',
          before: b.verdict,
          after: null,
        });

    // rule integrity: the rule documents the decision used must still equal the frozen DB rows
    const ruleIds = row.offers.map((o) => o.ruleVersionId).filter((x): x is string => !!x);
    const frozen = await this.prisma.productEligibilityRule.findMany({
      where: { id: { in: ruleIds } },
    });
    const integrity = s.products
      .filter((p) => p.ruleSource.source === 'RULE_VERSION')
      .map((p) => {
        const src = p.ruleSource as { ruleVersionId: string; version: number };
        const db = frozen.find((f) => f.id === src.ruleVersionId);
        return {
          product: p.slug,
          version: src.version,
          intact: !!db && JSON.stringify(canonical(db.rule)) === JSON.stringify(canonical(p.rule)),
        };
      });
    const rows = row.offers.length;
    await this.audit.record({
      actorId,
      action: 'eligibility.replayed',
      entityType: 'eligibility_request',
      entityId: row.id,
      metadata: { mode, differences: differences.length },
      ip: ctx.ip,
      requestId: ctx.requestId,
    });
    return {
      id,
      mode,
      engineVersion: s.engine.version,
      evaluatedAt: s.engine.at,
      replayedAt: now.toISOString(),
      identical: differences.length === 0,
      differences,
      ruleIntegrity: integrity,
      storedOfferRows: rows,
      bands: {
        income: row.incomeBand,
        age: row.ageBand,
        score: row.scoreBand,
        cityTier: row.cityTier,
      },
    };
  }
}

/** Key-order independent form of a JSON document, for equality of rule documents. */
export function canonical(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(canonical);
  if (v !== null && typeof v === 'object')
    return Object.fromEntries(
      Object.entries(v as Record<string, unknown>)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, x]) => [k, canonical(x)]),
    );
  return v;
}
