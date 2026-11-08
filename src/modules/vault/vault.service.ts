import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash, randomBytes } from 'node:crypto';
import { CryptoService } from '../../common/crypto/crypto.service';
import { SignedUrlService } from '../../common/files/signed-url.service';
import { publicId } from '../../common/utils/ids';
import { maskPan } from '../../common/utils/mask';
import { APP_ENV } from '../../config/config.module';
import { Env } from '../../config/env';
import { CustomerVaultDocument, Prisma, VaultDocumentShare } from '../../generated/prisma/client';
import { JobsService } from '../../infrastructure/jobs/jobs.service';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import {
  EXTRACTION_FIELDS,
  isExtractable,
  OCR_PORT,
  OcrPort,
  SENSITIVE_FIELDS,
} from '../../integrations/ocr/ocr.port';
import {
  MalwareScannerPort,
  SCANNER_PORT,
  STORAGE_PORT,
  StoragePort,
} from '../../integrations/ports';
import { AuditService } from '../audit/audit.service';
import { ConsentService } from '../consent/consent.service';
import { currentConsentText } from '../consent/dev-consent';
import { OPEN_APP_STATUSES } from '../application-journey/journey.state';
import {
  VAULT_EXTRACT_DEV_TEXT,
  VAULT_EXTRACT_PURPOSE,
  VAULT_SHARE_DEV_TEXT,
  VAULT_SHARE_PURPOSE,
} from './vault.consent';
import {
  checkFile,
  cleanFilename,
  cleanLabel,
  expiryState,
  extensionFor,
  prefillPatch,
  screenForAadhaar,
  VAULT_MAX_LIVE_DOCS,
  VaultKind,
  warningsFor,
} from './vault.validators';

interface Ctx {
  ip?: string;
  userAgent?: string;
  requestId?: string;
}

interface StoredField {
  name: string;
  value: string;
  confidenceBps: number;
  source: 'OCR' | 'USER';
}

const normDocType = (s: string): string => s.toUpperCase().replace(/[^A-Z0-9]+/g, '_');

@Injectable()
export class VaultService implements OnModuleInit {
  private readonly log = new Logger(VaultService.name);

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
    private readonly consent: ConsentService,
    private readonly signer: SignedUrlService,
    private readonly jobs: JobsService,
    @Inject(APP_ENV) private readonly env: Env,
    @Inject(STORAGE_PORT) private readonly storage: StoragePort,
    @Inject(SCANNER_PORT) private readonly scanner: MalwareScannerPort,
    @Inject(OCR_PORT) private readonly ocr: OcrPort,
  ) {}

  onModuleInit(): void {
    this.jobs.register(
      'vault.maintenance',
      async () => {
        await this.maintain();
      },
      { recurringMs: 3_600_000 },
    );
  }

  // ───────── ownership ─────────

  private async customerOf(userId: string) {
    const c = await this.prisma.customer.findUnique({ where: { userId } });
    if (!c || c.anonymizedAt) throw new NotFoundException();
    return c;
  }

  /** The caller's own live document (not deleted, not erased); anything else is a 404. */
  private async ownDoc(userId: string, docPublicId: string) {
    const c = await this.customerOf(userId);
    const d = await this.prisma.customerVaultDocument.findFirst({
      where: { publicId: docPublicId, customerId: c.id, deletedAt: null, erasedAt: null },
    });
    if (!d) throw new NotFoundException();
    return { customer: c, doc: d };
  }

  private effectiveStatus(d: CustomerVaultDocument, now = new Date()): string {
    return d.status === 'ACTIVE' && d.expiresAt && d.expiresAt <= now ? 'EXPIRED' : d.status;
  }

  // ───────── consents ─────────

  async consents(userId: string) {
    const out = [];
    for (const [purpose, text] of [
      [VAULT_EXTRACT_PURPOSE, VAULT_EXTRACT_DEV_TEXT],
      [VAULT_SHARE_PURPOSE, VAULT_SHARE_DEV_TEXT],
    ] as const) {
      const v = await currentConsentText(this.consent, this.env, purpose, text);
      out.push({
        purpose,
        version: v.version,
        text: v.text,
        // Sharing needs consent for each share; only extraction is a standing consent.
        standing: purpose === VAULT_EXTRACT_PURPOSE,
        granted:
          purpose === VAULT_EXTRACT_PURPOSE
            ? await this.consent.hasConsent('USER', userId, purpose)
            : false,
      });
    }
    return out;
  }

  async setExtractConsent(userId: string, granted: boolean, version: number, ctx: Ctx) {
    const cur = await currentConsentText(
      this.consent,
      this.env,
      VAULT_EXTRACT_PURPOSE,
      VAULT_EXTRACT_DEV_TEXT,
    );
    if (cur.version !== version)
      throw new ConflictException({
        message: 'Consent text has changed',
        currentVersion: cur.version,
      });
    await this.consent.record('USER', userId, VAULT_EXTRACT_PURPOSE, granted, 'WEB', ctx);
    await this.audit.record({
      actorId: userId,
      action: granted ? 'vault.extract_consent_granted' : 'vault.extract_consent_withdrawn',
      entityType: 'consent',
      metadata: { purpose: VAULT_EXTRACT_PURPOSE, version },
      ip: ctx.ip,
      requestId: ctx.requestId,
    });
    return { purpose: VAULT_EXTRACT_PURPOSE, granted, version };
  }

  // ───────── views ─────────

  private async view(
    d: CustomerVaultDocument & {
      shares?: (VaultDocumentShare & { application: { publicId: string; reference: string } })[];
    },
  ) {
    const now = new Date();
    return {
      id: d.publicId,
      kind: d.kind,
      label: d.label,
      filename: d.filenameEncrypted ? this.crypto.decrypt(d.filenameEncrypted) : null,
      mime: d.mime,
      sizeBytes: d.sizeBytes,
      status: this.effectiveStatus(d, now),
      expiry: expiryState(d.expiresAt, now),
      issuedAt: d.issuedAt,
      expiresAt: d.expiresAt,
      lastUsedAt: d.lastUsedAt,
      createdAt: d.createdAt,
      extractable: isExtractable(d.kind),
      shares: (d.shares ?? [])
        .filter((s) => !s.revokedAt)
        .map((s) => ({
          id: s.id,
          applicationId: s.application.publicId,
          applicationReference: s.application.reference,
          sharedAt: s.createdAt,
        })),
    };
  }

  private readonly include = {
    shares: {
      where: { revokedAt: null },
      include: { application: { select: { publicId: true, reference: true } } },
    },
  } satisfies Prisma.CustomerVaultDocumentInclude;

  async list(userId: string) {
    const c = await this.customerOf(userId);
    await this.expireDue(c.id);
    const docs = await this.prisma.customerVaultDocument.findMany({
      where: { customerId: c.id, deletedAt: null, erasedAt: null },
      orderBy: { createdAt: 'desc' },
      include: this.include,
    });
    return Promise.all(docs.map((d) => this.view(d)));
  }

  async one(userId: string, id: string) {
    const { doc } = await this.ownDoc(userId, id);
    const full = await this.prisma.customerVaultDocument.findUniqueOrThrow({
      where: { id: doc.id },
      include: this.include,
    });
    return this.view(full);
  }

  // ───────── upload / update / delete / download ─────────

  async upload(
    userId: string,
    file: { buffer: Buffer; originalname: string },
    dto: {
      kind: VaultKind;
      label?: string;
      issuedAt?: string;
      expiresAt?: string;
      attestMasked?: boolean;
    },
    ctx: Ctx,
  ) {
    const customer = await this.customerOf(userId);
    if (dto.kind === 'AADHAAR_MASKED' && dto.attestMasked !== true)
      throw new BadRequestException(
        'Please confirm that the first 8 digits of the Aadhaar number are hidden (attestMasked)',
      );
    const check = checkFile(dto.kind, file.buffer);
    if (!check.ok) throw new BadRequestException(check.message);
    const label = cleanLabel(dto.label);
    const filename = cleanFilename(file.originalname);
    if (screenForAadhaar({ label, filename: file.originalname, data: file.buffer }))
      throw new BadRequestException(
        'This looks like it contains a full Aadhaar number. We never store one: hide the first 8 digits and upload again.',
      );
    const dates = this.parseDates(dto.issuedAt, dto.expiresAt);
    const sha256 = createHash('sha256').update(file.buffer).digest('hex');

    const existing = await this.liveBySha(customer.id, sha256);
    if (existing)
      return { duplicate: true, document: await this.one(userId, existing.publicId), warnings: [] };

    const live = await this.prisma.customerVaultDocument.count({
      where: { customerId: customer.id, deletedAt: null },
    });
    if (live >= VAULT_MAX_LIVE_DOCS)
      throw new ConflictException(`Your vault is full (${VAULT_MAX_LIVE_DOCS} documents)`);

    const verdict = await this.scanner.scan(file.buffer);
    if (verdict === 'INFECTED') {
      await this.audit.record({
        actorId: userId,
        action: 'vault.infected',
        entityType: 'vault_document',
        metadata: { kind: dto.kind },
        ip: ctx.ip,
        requestId: ctx.requestId,
      });
      throw new BadRequestException('File rejected by security scan');
    }
    const key = `vault/${customer.id}/${randomBytes(16).toString('hex')}`;
    await this.storage.put(key, file.buffer);
    const status = verdict === 'CLEAN' ? 'ACTIVE' : 'PENDING_SCAN'; // UNAVAILABLE scanner => quarantined
    try {
      const row = await this.prisma.$transaction(async (tx) => {
        const created = await tx.customerVaultDocument.create({
          data: {
            publicId: publicId('vdoc'),
            customerId: customer.id,
            kind: dto.kind,
            label,
            storageRefEncrypted: this.crypto.encrypt(key),
            filenameEncrypted: this.crypto.encrypt(filename),
            mime: check.mime,
            sizeBytes: file.buffer.length,
            sha256,
            status,
            issuedAt: dates.issuedAt,
            expiresAt: dates.expiresAt,
          },
        });
        await this.audit.record(
          {
            actorId: userId,
            action: 'vault.uploaded',
            entityType: 'vault_document',
            entityId: created.publicId,
            metadata: { kind: dto.kind, status, sizeBytes: file.buffer.length },
            ip: ctx.ip,
            requestId: ctx.requestId,
          },
          tx,
        );
        return created;
      });
      return {
        duplicate: false,
        document: await this.one(userId, row.publicId),
        warnings: warningsFor(dto.kind),
      };
    } catch (e) {
      await this.storage.delete(key).catch(() => undefined);
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002') {
        // lost a race with an identical concurrent upload: return the winner
        const winner = await this.liveBySha(customer.id, sha256);
        if (winner)
          return {
            duplicate: true,
            document: await this.one(userId, winner.publicId),
            warnings: [],
          };
      }
      throw e;
    }
  }

  private liveBySha(customerId: string, sha256: string) {
    return this.prisma.customerVaultDocument.findFirst({
      where: { customerId, sha256, deletedAt: null },
    });
  }

  private parseDates(issued?: string, expires?: string) {
    const issuedAt = issued ? new Date(issued) : null;
    const expiresAt = expires ? new Date(expires) : null;
    if ((issuedAt && isNaN(+issuedAt)) || (expiresAt && isNaN(+expiresAt)))
      throw new BadRequestException('Dates must be valid ISO dates');
    if (issuedAt && expiresAt && expiresAt <= issuedAt)
      throw new BadRequestException('The expiry date must be after the issue date');
    return { issuedAt, expiresAt };
  }

  async update(
    userId: string,
    id: string,
    dto: { label?: string | null; issuedAt?: string | null; expiresAt?: string | null },
    ctx: Ctx,
  ) {
    const { doc } = await this.ownDoc(userId, id);
    const issuedAt =
      dto.issuedAt === undefined
        ? doc.issuedAt
        : dto.issuedAt === null
          ? null
          : new Date(dto.issuedAt);
    const expiresAt =
      dto.expiresAt === undefined
        ? doc.expiresAt
        : dto.expiresAt === null
          ? null
          : new Date(dto.expiresAt);
    this.parseDates(issuedAt?.toISOString(), expiresAt?.toISOString());
    const data: Prisma.CustomerVaultDocumentUpdateInput = { issuedAt, expiresAt };
    if (dto.label !== undefined)
      data.label = dto.label === null ? null : (cleanLabel(dto.label) ?? null);
    // moving the expiry into the future revives an EXPIRED document; a past expiry is applied by the next sweep
    if (doc.status === 'EXPIRED' && (!expiresAt || expiresAt > new Date())) data.status = 'ACTIVE';
    await this.prisma.$transaction(async (tx) => {
      await tx.customerVaultDocument.update({ where: { id: doc.id }, data });
      await this.audit.record(
        {
          actorId: userId,
          action: 'vault.updated',
          entityType: 'vault_document',
          entityId: doc.publicId,
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
    });
    return this.one(userId, id);
  }

  /** Soft delete. Live shares are revoked with it; the blob is removed by the erasure / retention job. */
  async remove(userId: string, id: string, ctx: Ctx) {
    const { doc } = await this.ownDoc(userId, id);
    const shares = await this.prisma.vaultDocumentShare.findMany({
      where: { documentId: doc.id, revokedAt: null },
      select: { id: true, application: { select: { publicId: true } } },
    });
    const copies: string[] = [];
    for (const s of shares) {
      const r = await this.revokeShare(
        userId,
        s.application.publicId,
        s.id,
        ctx,
        'document_deleted',
      );
      if (r.removedKey) copies.push(r.removedKey);
    }
    await this.prisma.$transaction(async (tx) => {
      await tx.customerVaultDocument.update({
        where: { id: doc.id },
        data: { deletedAt: new Date(), status: 'DELETED' },
      });
      await this.audit.record(
        {
          actorId: userId,
          action: 'vault.deleted',
          entityType: 'vault_document',
          entityId: doc.publicId,
          metadata: { revokedShares: shares.length },
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
    });
  }

  async downloadUrl(userId: string, id: string, ctx: Ctx) {
    const { doc } = await this.ownDoc(userId, id);
    const st = this.effectiveStatus(doc);
    if (st !== 'ACTIVE' && st !== 'EXPIRED')
      throw new ConflictException('This document is not available (pending scan or blocked)');
    await this.audit.record({
      actorId: userId,
      action: 'vault.download_url_issued',
      entityType: 'vault_document',
      entityId: doc.publicId,
      ip: ctx.ip,
      requestId: ctx.requestId,
    });
    return this.signer.sign({
      key: this.crypto.decrypt(doc.storageRefEncrypted),
      filename: doc.filenameEncrypted ? this.crypto.decrypt(doc.filenameEncrypted) : 'document',
      mime: doc.mime,
      actorId: userId,
    });
  }

  // ───────── expiry + scan maintenance ─────────

  /** Marks ACTIVE documents whose expiry has passed as EXPIRED (optionally for one customer). */
  async expireDue(customerId?: string): Promise<number> {
    const r = await this.prisma.customerVaultDocument.updateMany({
      where: {
        status: 'ACTIVE',
        deletedAt: null,
        expiresAt: { lte: new Date() },
        ...(customerId ? { customerId } : {}),
      },
      data: { status: 'EXPIRED' },
    });
    return r.count;
  }

  /** Hourly job: expiry sweep and re-scan of documents that were quarantined while the scanner was unavailable. */
  async maintain(): Promise<{ expired: number; rescanned: number }> {
    const expired = await this.expireDue();
    const pending = await this.prisma.customerVaultDocument.findMany({
      where: { status: 'PENDING_SCAN', deletedAt: null, erasedAt: null },
      take: 50,
    });
    let rescanned = 0;
    for (const d of pending) {
      try {
        const buf = await this.storage.get(this.crypto.decrypt(d.storageRefEncrypted));
        const v = await this.scanner.scan(buf);
        if (v === 'UNAVAILABLE') continue;
        await this.prisma.customerVaultDocument.update({
          where: { id: d.id },
          data: { status: v === 'CLEAN' ? 'ACTIVE' : 'INFECTED' },
        });
        rescanned++;
      } catch (e) {
        this.log.warn(`rescan failed for ${d.publicId}: ${e instanceof Error ? e.name : 'error'}`);
      }
    }
    return { expired, rescanned };
  }

  // ───────── extraction ─────────

  private async decodeFields(e: { fieldsEncrypted: string | null }): Promise<StoredField[]> {
    if (!e.fieldsEncrypted) return [];
    const parsed = JSON.parse(this.crypto.decrypt(e.fieldsEncrypted)) as { fields: StoredField[] };
    return parsed.fields;
  }

  private async extractionView(e: {
    id: string;
    status: string;
    provider: string;
    simulated: boolean;
    confidenceBps: number | null;
    reviewStatus: string;
    createdAt: Date;
    completedAt: Date | null;
    fieldsEncrypted: string | null;
    vaultDocument: { publicId: string; kind: string } | null;
  }) {
    const fields = await this.decodeFields(e);
    return {
      id: e.id,
      documentId: e.vaultDocument?.publicId ?? null,
      kind: e.vaultDocument?.kind ?? null,
      status: e.status,
      provider: e.provider,
      simulated: e.simulated,
      overallConfidenceBps: e.confidenceBps,
      reviewStatus: e.reviewStatus,
      createdAt: e.createdAt,
      completedAt: e.completedAt,
      fields: fields.map((f) => ({
        name: f.name,
        value: SENSITIVE_FIELDS.has(f.name) ? maskPan(f.value) : f.value,
        masked: SENSITIVE_FIELDS.has(f.name),
        confidenceBps: f.confidenceBps,
        source: f.source,
      })),
    };
  }

  async extract(userId: string, id: string, ctx: Ctx) {
    const { doc } = await this.ownDoc(userId, id);
    if (!(await this.consent.hasConsent('USER', userId, VAULT_EXTRACT_PURPOSE)))
      throw new ForbiddenException({
        message: 'Your consent is required to read this document automatically',
        reason: 'CONSENT_REQUIRED',
        purpose: VAULT_EXTRACT_PURPOSE,
      });
    if (this.effectiveStatus(doc) !== 'ACTIVE')
      throw new ConflictException('Only active documents can be read');
    if (!isExtractable(doc.kind))
      throw new BadRequestException('This document type cannot be read automatically');
    const row = await this.prisma.documentExtraction.create({
      data: {
        vaultDocumentId: doc.id,
        provider: this.ocr.provider,
        simulated: this.ocr.isSimulator,
        status: 'PENDING',
      },
    });
    let result;
    try {
      const data = await this.storage.get(this.crypto.decrypt(doc.storageRefEncrypted));
      result = await this.ocr.extract({
        kind: doc.kind,
        mime: doc.mime,
        data,
        referenceId: doc.publicId,
      });
    } catch (e) {
      await this.prisma.documentExtraction.update({
        where: { id: row.id },
        data: { status: 'FAILED', error: 'extraction_failed', completedAt: new Date() },
      });
      this.log.warn(
        `extraction failed for ${doc.publicId}: ${e instanceof Error ? e.name : 'error'}`,
      );
      throw new ServiceUnavailableException('We could not read this document right now');
    }
    const stored: StoredField[] = result.fields.map((f) => ({ ...f, source: 'OCR' as const }));
    const done = await this.prisma.$transaction(async (tx) => {
      const u = await tx.documentExtraction.update({
        where: { id: row.id },
        data: {
          status: 'COMPLETED',
          provider: result.provider,
          simulated: result.simulated,
          confidenceBps: result.overallConfidenceBps,
          fieldsEncrypted: this.crypto.encrypt(JSON.stringify({ fields: stored })),
          completedAt: new Date(),
        },
        include: { vaultDocument: { select: { publicId: true, kind: true } } },
      });
      await this.audit.record(
        {
          actorId: userId,
          action: 'vault.extracted',
          entityType: 'vault_document',
          entityId: doc.publicId,
          metadata: {
            kind: doc.kind,
            provider: result.provider,
            simulated: result.simulated,
            fields: stored.length,
          },
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
      return u;
    });
    return this.extractionView(done);
  }

  async extractions(userId: string, id: string) {
    const { doc } = await this.ownDoc(userId, id);
    const rows = await this.prisma.documentExtraction.findMany({
      where: { vaultDocumentId: doc.id },
      orderBy: { createdAt: 'desc' },
      take: 5,
      include: { vaultDocument: { select: { publicId: true, kind: true } } },
    });
    return Promise.all(rows.map((r) => this.extractionView(r)));
  }

  private async ownExtraction(userId: string, extractionId: string) {
    const c = await this.customerOf(userId);
    const e = await this.prisma.documentExtraction.findFirst({
      where: {
        id: extractionId,
        vaultDocument: { customerId: c.id, deletedAt: null, erasedAt: null },
      },
      include: { vaultDocument: { select: { publicId: true, kind: true } } },
    });
    if (!e) throw new NotFoundException();
    return e;
  }

  /** The customer's decision on extracted values. Nothing prefills anything before CONFIRM / CORRECT. */
  async review(
    userId: string,
    extractionId: string,
    dto: { action: 'CONFIRM' | 'CORRECT' | 'REJECT'; fields?: Record<string, string> },
    ctx: Ctx,
  ) {
    const e = await this.ownExtraction(userId, extractionId);
    if (e.status !== 'COMPLETED' || e.reviewStatus !== 'UNREVIEWED')
      throw new ConflictException('This extraction has already been reviewed');
    const kind = e.vaultDocument?.kind ?? '';
    let fieldsEncrypted: string | null = e.fieldsEncrypted;
    let reviewStatus: 'CONFIRMED' | 'CORRECTED' | 'REJECTED' = 'CONFIRMED';
    if (dto.action === 'REJECT') {
      reviewStatus = 'REJECTED';
      fieldsEncrypted = null; // keep nothing the customer said was wrong
    } else if (dto.action === 'CORRECT') {
      const edits = dto.fields ?? {};
      const allowed = EXTRACTION_FIELDS[kind] ?? {};
      const merged = new Map((await this.decodeFields(e)).map((f) => [f.name, f]));
      for (const [name, raw] of Object.entries(edits)) {
        const value = String(raw).trim();
        const check = allowed[name];
        if (!check) throw new BadRequestException(`Unknown field: ${name}`);
        if (!check(value)) throw new BadRequestException(`Invalid value for ${name}`);
        merged.set(name, { name, value, confidenceBps: 10_000, source: 'USER' });
      }
      if (!Object.keys(edits).length) throw new BadRequestException('No corrections were supplied');
      reviewStatus = 'CORRECTED';
      fieldsEncrypted = this.crypto.encrypt(JSON.stringify({ fields: [...merged.values()] }));
    }
    const r = await this.prisma.documentExtraction.updateMany({
      where: { id: e.id, reviewStatus: 'UNREVIEWED' },
      data: { reviewStatus, fieldsEncrypted, reviewedAt: new Date() },
    });
    if (r.count !== 1) throw new ConflictException('This extraction has already been reviewed');
    await this.audit.record({
      actorId: userId,
      action: 'vault.extraction_reviewed',
      entityType: 'vault_document',
      entityId: e.vaultDocument?.publicId,
      metadata: { reviewStatus },
      ip: ctx.ip,
      requestId: ctx.requestId,
    });
    return this.extractionView(await this.ownExtraction(userId, extractionId));
  }

  /**
   * Opt-in prefill hook. Returns the confirmed values mapped to the eligibility form's field names. Nothing is stored
   * or applied server side: the web app (or API client) decides whether to copy the patch into the form.
   */
  async prefill(userId: string, extractionId: string, ctx: Ctx) {
    const e = await this.ownExtraction(userId, extractionId);
    if (e.status !== 'COMPLETED' || !['CONFIRMED', 'CORRECTED'].includes(e.reviewStatus))
      throw new ConflictException('Confirm the extracted values before using them');
    const fields = Object.fromEntries((await this.decodeFields(e)).map((f) => [f.name, f.value]));
    const patch = prefillPatch(e.vaultDocument?.kind ?? '', fields);
    await this.audit.record({
      actorId: userId,
      action: 'vault.prefill_issued',
      entityType: 'vault_document',
      entityId: e.vaultDocument?.publicId,
      metadata: { target: 'ELIGIBILITY_PROFILE', keys: Object.keys(patch) },
      ip: ctx.ip,
      requestId: ctx.requestId,
    });
    return { target: 'ELIGIBILITY_PROFILE', applied: false, simulated: e.simulated, patch };
  }

  // ───────── shares ─────────

  private async ownApp(userId: string, appPublicId: string) {
    const c = await this.customerOf(userId);
    const app = await this.prisma.application.findFirst({
      where: { publicId: appPublicId, customerId: c.id },
    });
    if (!app) throw new NotFoundException();
    const product = await this.prisma.product.findUnique({
      where: { id: app.productId },
      select: { documentsRequired: true },
    });
    return {
      customer: c,
      app: { ...app, product: { documentsRequired: product?.documentsRequired ?? [] } },
    };
  }

  async shareConsent() {
    const v = await currentConsentText(
      this.consent,
      this.env,
      VAULT_SHARE_PURPOSE,
      VAULT_SHARE_DEV_TEXT,
    );
    return { purpose: VAULT_SHARE_PURPOSE, version: v.version, text: v.text };
  }

  private shareView(
    s: VaultDocumentShare & { document: { publicId: string; kind: string; label: string | null } },
  ) {
    return {
      id: s.id,
      documentId: s.document.publicId,
      kind: s.document.kind,
      label: s.document.label,
      sharedAt: s.createdAt,
      revokedAt: s.revokedAt,
      status: s.revokedAt ? 'REVOKED' : 'SHARED',
    };
  }

  async listShares(userId: string, appPublicId: string) {
    const { app } = await this.ownApp(userId, appPublicId);
    const rows = await this.prisma.vaultDocumentShare.findMany({
      where: { applicationId: app.id },
      orderBy: { createdAt: 'desc' },
      include: { document: { select: { publicId: true, kind: true, label: true } } },
    });
    return rows.map((r) => this.shareView(r));
  }

  async share(
    userId: string,
    appPublicId: string,
    dto: { documentId: string; consent: boolean; consentVersion: number },
    ctx: Ctx,
  ) {
    const { app } = await this.ownApp(userId, appPublicId);
    const { doc } = await this.ownDoc(userId, dto.documentId);
    if (!OPEN_APP_STATUSES.has(app.status))
      throw new ConflictException('This application is closed; documents can no longer be shared');
    if (dto.consent !== true)
      throw new ForbiddenException({
        message: 'Your consent is required to share this document',
        reason: 'CONSENT_REQUIRED',
        purpose: VAULT_SHARE_PURPOSE,
      });
    const cur = await currentConsentText(
      this.consent,
      this.env,
      VAULT_SHARE_PURPOSE,
      VAULT_SHARE_DEV_TEXT,
    );
    if (cur.version !== dto.consentVersion)
      throw new ConflictException({
        message: 'Consent text has changed',
        currentVersion: cur.version,
      });
    const st = this.effectiveStatus(doc);
    if (st === 'EXPIRED')
      throw new ConflictException('This document has expired; upload a current one');
    if (st !== 'ACTIVE')
      throw new ConflictException('This document is not available (pending scan or blocked)');
    const dup = await this.prisma.vaultDocumentShare.findFirst({
      where: { documentId: doc.id, applicationId: app.id, revokedAt: null },
    });
    if (dup) throw new ConflictException('This document is already shared with this application');

    const slots = await this.prisma.applicationDocument.findMany({
      where: { applicationId: app.id },
    });
    const slot = slots.find((s) => normDocType(s.docType) === doc.kind);
    if (slot && ['UPLOADED', 'VERIFIED', 'PENDING_SCAN'].includes(slot.status))
      throw new ConflictException('A document is already on file for this requirement');

    // The application gets its own copy of the blob so that replacing or deleting either side never affects the other.
    const src = await this.storage.get(this.crypto.decrypt(doc.storageRefEncrypted));
    const slotKeyId = slot?.id ?? randomBytes(6).toString('hex');
    const copyKey = `apps/${app.id}/${slotKeyId}-vault-${randomBytes(8).toString('hex')}`;
    await this.storage.put(copyKey, src);
    const shareFilename = `${doc.kind.toLowerCase()}-from-vault.${extensionFor(doc.mime)}`;
    try {
      const out = await this.prisma.$transaction(async (tx) => {
        const rec = await tx.consentRecord.create({
          data: {
            subjectType: 'USER',
            subjectId: userId,
            consentVersionId: cur.id,
            granted: true,
            channel: 'WEB',
            ip: ctx.ip,
            userAgent: ctx.userAgent,
          },
        });
        const fileData = {
          status: 'UPLOADED',
          storageKey: copyKey,
          filename: shareFilename,
          mime: doc.mime,
          sizeBytes: doc.sizeBytes,
          sha256: doc.sha256,
          uploadedBy: userId,
          reviewNote: null,
        };
        const appDoc = slot
          ? await tx.applicationDocument.update({ where: { id: slot.id }, data: fileData })
          : await tx.applicationDocument.create({
              data: { applicationId: app.id, docType: doc.kind, ...fileData },
            });
        const share = await tx.vaultDocumentShare.create({
          data: {
            documentId: doc.id,
            applicationId: app.id,
            applicationDocumentId: appDoc.id,
            consentRecordId: rec.id,
            sharedBy: userId,
          },
          include: { document: { select: { publicId: true, kind: true, label: true } } },
        });
        await tx.customerVaultDocument.update({
          where: { id: doc.id },
          data: { lastUsedAt: new Date() },
        });
        await this.audit.record(
          {
            actorId: userId,
            action: 'vault.shared',
            entityType: 'application',
            entityId: app.id,
            metadata: {
              documentId: doc.publicId,
              kind: doc.kind,
              shareId: share.id,
              consentVersion: cur.version,
              consentRecordId: rec.id,
            },
            ip: ctx.ip,
            requestId: ctx.requestId,
          },
          tx,
        );
        return share;
      });
      return this.shareView(out);
    } catch (e) {
      await this.storage.delete(copyKey).catch(() => undefined);
      if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === 'P2002')
        throw new ConflictException('This document is already shared with this application');
      throw e;
    }
  }

  /** Withdraws a share: the application's copy is removed and a withdrawal is recorded. Returns the removed blob key. */
  async revokeShare(
    userId: string,
    appPublicId: string,
    shareId: string,
    ctx: Ctx,
    reason = 'customer_revoked',
  ): Promise<{ removedKey: string | null }> {
    const { app } = await this.ownApp(userId, appPublicId);
    const s = await this.prisma.vaultDocumentShare.findFirst({
      where: { id: shareId, applicationId: app.id, document: { customer: { userId } } },
    });
    if (!s) throw new NotFoundException();
    if (s.revokedAt) throw new ConflictException('This share was already withdrawn');
    const rec = await this.prisma.consentRecord.findUnique({ where: { id: s.consentRecordId } });
    let removedKey: string | null = null;
    await this.prisma.$transaction(async (tx) => {
      const flipped = await tx.vaultDocumentShare.updateMany({
        where: { id: s.id, revokedAt: null },
        data: { revokedAt: new Date() },
      });
      if (flipped.count !== 1) throw new ConflictException('This share was already withdrawn');
      if (rec)
        await tx.consentRecord.create({
          data: {
            subjectType: 'USER',
            subjectId: userId,
            consentVersionId: rec.consentVersionId,
            granted: false,
            channel: 'WEB',
            ip: ctx.ip,
            userAgent: ctx.userAgent,
          },
        });
      if (s.applicationDocumentId) {
        const slot = await tx.applicationDocument.findUnique({
          where: { id: s.applicationDocumentId },
        });
        if (slot) {
          removedKey = slot.storageKey;
          const required = app.product.documentsRequired
            .map(normDocType)
            .includes(normDocType(slot.docType));
          if (required)
            await tx.applicationDocument.update({
              where: { id: slot.id },
              data: {
                status: 'REQUESTED',
                storageKey: null,
                filename: null,
                mime: null,
                sizeBytes: null,
                sha256: null,
                uploadedBy: null,
                reviewNote: 'The customer withdrew this shared document',
              },
            });
          else await tx.applicationDocument.delete({ where: { id: slot.id } });
        }
      }
      await this.audit.record(
        {
          actorId: userId,
          action: 'vault.share_revoked',
          entityType: 'application',
          entityId: app.id,
          metadata: { shareId: s.id, reason },
          ip: ctx.ip,
          requestId: ctx.requestId,
        },
        tx,
      );
    });
    if (removedKey) await this.storage.delete(removedKey).catch(() => undefined);
    return { removedKey };
  }

  // ───────── staff (metadata only) ─────────

  async adminList(
    q: { status?: string; kind?: string; customer?: string; page: number; pageSize: number },
    actorId: string,
    ctx: Ctx,
  ) {
    const where: Prisma.CustomerVaultDocumentWhereInput = {
      ...(q.status ? { status: q.status as never } : {}),
      ...(q.kind ? { kind: q.kind } : {}),
      ...(q.customer ? { customer: { publicId: q.customer } } : {}),
    };
    const [rows, total] = await Promise.all([
      this.prisma.customerVaultDocument.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (q.page - 1) * q.pageSize,
        take: q.pageSize,
        select: {
          publicId: true,
          kind: true,
          status: true,
          mime: true,
          sizeBytes: true,
          expiresAt: true,
          createdAt: true,
          deletedAt: true,
          erasedAt: true,
          lastUsedAt: true,
          customer: { select: { publicId: true } },
          _count: { select: { shares: { where: { revokedAt: null } } } },
        },
      }),
      this.prisma.customerVaultDocument.count({ where }),
    ]);
    await this.audit.record({
      actorId,
      action: 'vault.admin_viewed',
      entityType: 'vault_document',
      metadata: {
        count: rows.length,
        filtered: Object.keys(q).filter((k) => !['page', 'pageSize'].includes(k)),
      },
      ip: ctx.ip,
      requestId: ctx.requestId,
    });
    const now = new Date();
    return {
      data: rows.map((r) => ({
        id: r.publicId,
        customerId: r.customer.publicId,
        kind: r.kind,
        status: r.deletedAt
          ? 'DELETED'
          : r.status === 'ACTIVE' && r.expiresAt && r.expiresAt <= now
            ? 'EXPIRED'
            : r.status,
        mime: r.mime,
        sizeBytes: r.sizeBytes,
        expiresAt: r.expiresAt,
        createdAt: r.createdAt,
        lastUsedAt: r.lastUsedAt,
        deletedAt: r.deletedAt,
        erased: !!r.erasedAt,
        liveShares: r._count.shares,
      })),
      meta: { page: q.page, pageSize: q.pageSize, total },
    };
  }

  /** Vault documents shared into an application (no filenames, no contents). Download uses the application document route. */
  async adminApplicationShares(applicationId: string, actorId: string, ctx: Ctx) {
    const app = await this.prisma.application.findUnique({
      where: { id: applicationId },
      select: { id: true },
    });
    if (!app) throw new NotFoundException();
    const rows = await this.prisma.vaultDocumentShare.findMany({
      where: { applicationId },
      orderBy: { createdAt: 'desc' },
      include: {
        document: {
          select: {
            publicId: true,
            kind: true,
            mime: true,
            sizeBytes: true,
            expiresAt: true,
            status: true,
          },
        },
      },
    });
    await this.audit.record({
      actorId,
      action: 'vault.admin_shares_viewed',
      entityType: 'application',
      entityId: applicationId,
      metadata: { count: rows.length },
      ip: ctx.ip,
      requestId: ctx.requestId,
    });
    return rows.map((r) => ({
      id: r.id,
      documentId: r.document.publicId,
      kind: r.document.kind,
      mime: r.document.mime,
      sizeBytes: r.document.sizeBytes,
      documentExpiresAt: r.document.expiresAt,
      sharedAt: r.createdAt,
      revokedAt: r.revokedAt,
      applicationDocumentId: r.revokedAt ? null : r.applicationDocumentId,
    }));
  }
}
