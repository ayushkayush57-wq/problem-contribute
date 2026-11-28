import { createHash, randomBytes } from 'node:crypto';
import {
  BadRequestException,
  GoneException,
  HttpException,
  HttpStatus,
  Inject,
  Injectable,
  NotFoundException,
  OnModuleInit,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ClientCtx } from '../../common/decorators/auth.decorators';
import { CryptoService } from '../../common/crypto/crypto.service';
import { PiiService } from '../../common/crypto/pii.service';
import { publicId } from '../../common/utils/ids';
import { APP_ENV } from '../../config/config.module';
import { Env } from '../../config/env';
import { LLM_PORT, LlmPort } from '../../integrations/llm/llm.port';
import { Prisma } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { JobsService } from '../../infrastructure/jobs/jobs.service';
import { CallbacksService, CALLBACK_TOPICS } from '../cx/callbacks.service';
import { ConsentService } from '../consent/consent.service';
import { SettingsService } from '../settings/settings.service';
import { AnswerEngine, DEFAULT_ENGINE_OPTIONS, EngineReply } from './answer-engine';
import { KnowledgeService } from './knowledge.service';
import { ChatTools } from './tools';
import { cleanUserText, redactPii } from './text';

export const CHAT_CONSENT_PURPOSE = 'CHATBOT_TRANSCRIPT';
export const CHAT_CONSENT_TEXT =
  'I agree that Fincaploan may save the text of this chat conversation, with personal identifiers such as phone numbers, PAN, Aadhaar and card numbers masked, to improve the assistant and to help me if I ask for follow-up. I can withdraw this at any time, which deletes the saved transcript.';
export const MAX_MESSAGE_CHARS = 1000;
const SESSION_IDLE_MS = 2 * 3_600_000;
const MAX_USER_MESSAGES_PER_SESSION = 60;
const MAX_PER_MINUTE_PER_SESSION = 10;
const MAX_PER_IP_PER_DAY = 300;
const MAX_SESSIONS_PER_IP_PER_DAY = 40;
const NOT_STORED = '[transcript not saved: no consent]';
export const ESCALATION_REASONS = [
  'USER_REQUEST',
  'LOW_CONFIDENCE',
  'SENSITIVE_TOPIC',
  'COMPLAINT',
  'GUARDRAIL',
] as const;

const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

type SessionRow = Prisma.ChatSessionGetPayload<object>;
interface Turn {
  role: 'user' | 'assistant';
  content: string;
}
const dayKey = () => new Date().toISOString().slice(0, 10);

/** Bounded in-memory transcript store for sessions without transcript consent (never written to the database). */
class MemoryTranscripts {
  private readonly m = new Map<string, { turns: Turn[]; exp: number }>();
  get(id: string): Turn[] | null {
    const e = this.m.get(id);
    if (!e || e.exp < Date.now()) {
      this.m.delete(id);
      return null;
    }
    return e.turns;
  }
  push(id: string, ...t: Turn[]): void {
    if (this.m.size > 2000) {
      for (const [k, v] of this.m) if (v.exp < Date.now()) this.m.delete(k);
      if (this.m.size > 2000) this.m.delete(this.m.keys().next().value as string);
    }
    const turns = [...(this.m.get(id)?.turns ?? []), ...t].slice(-20);
    this.m.set(id, { turns, exp: Date.now() + SESSION_IDLE_MS });
  }
  drop(id: string): void {
    this.m.delete(id);
  }
}

@Injectable()
export class ChatService implements OnModuleInit {
  private readonly mem = new MemoryTranscripts();
  private readonly ipDay = new Map<string, { day: string; msgs: number; sessions: number }>();
  private spend: { at: number; tokens: number; usd: number } | null = null;
  readonly engine: AnswerEngine;

  constructor(
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly pii: PiiService,
    private readonly consent: ConsentService,
    private readonly settings: SettingsService,
    private readonly callbacks: CallbacksService,
    private readonly jobs: JobsService,
    knowledge: KnowledgeService,
    tools: ChatTools,
    @Inject(LLM_PORT) private readonly llm: LlmPort,
    @Inject(APP_ENV) private readonly env: Env,
  ) {
    this.engine = new AnswerEngine(knowledge, tools, llm, {
      ...DEFAULT_ENGINE_OPTIONS,
      maxOutputTokens: env.CHATBOT_MAX_OUTPUT_TOKENS,
      englishOnly: true,
    });
    // a rebuilt knowledge base means the catalogue changed: drop the tools' cached catalogue snapshot too
    knowledge.onRebuilt(() => tools.invalidateSnapshot());
  }

  onModuleInit(): void {
    this.jobs.register(
      'chatbot.expire_sessions',
      () => this.expireSessions().then(() => undefined),
      {
        recurringMs: 30 * 60_000,
      },
    );
  }

  // ───────────────────────────── config ─────────────────────────────

  async config() {
    const enabled = (await this.settings.get<boolean>('chatbot.enabled')) !== false;
    return {
      enabled,
      simulated: this.llm.isSimulator,
      provider: this.llm.provider,
      // The site is English-only: the assistant always replies in English.
      locales: ['en'],
      maxMessageChars: MAX_MESSAGE_CHARS,
      disclosure:
        'You are chatting with an AI assistant. It answers only from information published on this site, can make mistakes, and does not give personal financial advice. Please do not share PAN, Aadhaar, card numbers or OTPs.',
      transcriptConsentText: CHAT_CONSENT_TEXT,
    };
  }

  // ───────────────────────────── sessions ─────────────────────────────

  private bumpIp(ip: string | undefined, what: 'msgs' | 'sessions', max: number): void {
    const k = sha256(ip ?? 'unknown');
    let e = this.ipDay.get(k);
    if (!e || e.day !== dayKey()) {
      if (this.ipDay.size > 20_000) this.ipDay.clear();
      e = { day: dayKey(), msgs: 0, sessions: 0 };
      this.ipDay.set(k, e);
    }
    if (e[what] >= max)
      throw new HttpException(
        'Daily chat limit reached. Please try again tomorrow, or request a callback.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    e[what]++;
  }

  private async ensureConsentText(): Promise<void> {
    if (!(await this.consent.currentVersion(CHAT_CONSENT_PURPOSE)))
      await this.consent
        .publishVersion(CHAT_CONSENT_PURPOSE, CHAT_CONSENT_TEXT, new Date())
        .catch(() => undefined);
  }

  async createSession(
    input: { locale?: string; transcriptConsent?: boolean },
    customerId: string | null,
    ctx: ClientCtx,
  ) {
    if ((await this.settings.get<boolean>('chatbot.enabled')) === false)
      throw new ServiceUnavailableException('The assistant is currently switched off');
    this.bumpIp(ctx.ip, 'sessions', MAX_SESSIONS_PER_IP_PER_DAY);
    const token = randomBytes(24).toString('base64url');
    const pid = publicId('cht');
    let consentRecordId: string | null = null;
    if (input.transcriptConsent) {
      await this.ensureConsentText();
      consentRecordId = (
        await this.consent.record('CHAT_SESSION', pid, CHAT_CONSENT_PURPOSE, true, 'WEB', ctx)
      ).id;
    }
    const row = await this.prisma.chatSession.create({
      data: {
        publicId: pid,
        customerId,
        anonTokenHash: sha256(token),
        locale: 'en',
        consentRecordId,
        expiresAt: new Date(Date.now() + SESSION_IDLE_MS),
      },
    });
    return {
      sessionId: row.publicId,
      token,
      expiresAt: row.expiresAt,
      transcriptSaved: !!consentRecordId,
      simulated: this.llm.isSimulator,
    };
  }

  /** Token-bound lookup: the bearer of the session token owns the session. Wrong token and unknown id are both 404. */
  async authorize(publicSessionId: string, token: string | undefined): Promise<SessionRow> {
    if (!token || token.length < 16 || token.length > 128) throw new NotFoundException();
    const row = await this.prisma.chatSession.findUnique({
      where: { anonTokenHash: sha256(token) },
    });
    if (!row || row.publicId !== publicSessionId) throw new NotFoundException();
    if (row.expiresAt < new Date() || row.status === 'EXPIRED' || row.status === 'CLOSED')
      throw new GoneException('This chat has ended. Please start a new one.');
    return row;
  }

  async setTranscriptConsent(s: SessionRow, granted: boolean, ctx: ClientCtx) {
    if (granted) {
      if (s.consentRecordId) return { transcriptSaved: true };
      await this.ensureConsentText();
      const rec = await this.consent.record(
        'CHAT_SESSION',
        s.publicId,
        CHAT_CONSENT_PURPOSE,
        true,
        'WEB',
        ctx,
      );
      await this.prisma.chatSession.update({
        where: { id: s.id },
        data: { consentRecordId: rec.id },
      });
      return { transcriptSaved: true };
    }
    if (s.consentRecordId) {
      await this.consent.record(
        'CHAT_SESSION',
        s.publicId,
        CHAT_CONSENT_PURPOSE,
        false,
        'WEB',
        ctx,
      );
      await this.prisma.$transaction(async (tx) => {
        await tx.chatSession.update({ where: { id: s.id }, data: { consentRecordId: null } });
        await tx.$executeRawUnsafe(`SET LOCAL app.retention_purge = 'on'`);
        await tx.chatMessage.deleteMany({ where: { sessionId: s.id } });
      });
    }
    return { transcriptSaved: false };
  }

  async closeSession(s: SessionRow) {
    this.mem.drop(s.id);
    await this.prisma.chatSession.update({ where: { id: s.id }, data: { status: 'CLOSED' } });
  }

  // ───────────────────────────── budget ─────────────────────────────

  private async loadSpend(force = false): Promise<{ at: number; tokens: number; usd: number }> {
    if (!force && this.spend && Date.now() - this.spend.at <= 30_000) return this.spend;
    const start = new Date();
    start.setUTCHours(0, 0, 0, 0);
    const a = await this.prisma.chatMessage.aggregate({
      where: { createdAt: { gte: start }, role: 'ASSISTANT' },
      _sum: { tokensIn: true, tokensOut: true },
    });
    const tin = a._sum.tokensIn ?? 0;
    const tout = a._sum.tokensOut ?? 0;
    this.spend = {
      at: Date.now(),
      tokens: tin + tout,
      usd:
        (tin * this.env.CHATBOT_INPUT_USD_PER_MTOK + tout * this.env.CHATBOT_OUTPUT_USD_PER_MTOK) /
        1e6,
    };
    return this.spend;
  }

  private async budgetOk(): Promise<boolean> {
    if (this.llm.isSimulator) return true;
    const spend = await this.loadSpend();
    if (spend.tokens >= this.env.CHATBOT_DAILY_TOKEN_LIMIT) return false;
    if (
      this.env.CHATBOT_DAILY_COST_LIMIT_USD > 0 &&
      spend.usd >= this.env.CHATBOT_DAILY_COST_LIMIT_USD
    )
      return false;
    return true;
  }

  async spendToday() {
    const spend = await this.loadSpend(true);
    return {
      tokens: spend.tokens,
      estimatedUsd: Math.round(spend.usd * 10_000) / 10_000,
      tokenLimit: this.env.CHATBOT_DAILY_TOKEN_LIMIT,
      costLimitUsd: this.env.CHATBOT_DAILY_COST_LIMIT_USD || null,
    };
  }

  // ───────────────────────────── messages ─────────────────────────────

  private async history(s: SessionRow): Promise<Turn[]> {
    const m = this.mem.get(s.id);
    if (m) return m;
    if (!s.consentRecordId) return [];
    const rows = await this.prisma.chatMessage.findMany({
      where: { sessionId: s.id, role: { in: ['USER', 'ASSISTANT'] } },
      orderBy: { createdAt: 'desc' },
      take: 12,
    });
    const turns = rows.reverse().map((r): Turn => ({
      role: r.role === 'USER' ? 'user' : 'assistant',
      content: this.crypto.decrypt(r.contentEncrypted),
    }));
    if (turns.length) this.mem.push(s.id, ...turns);
    return turns;
  }

  async send(s: SessionRow, input: { message: string; locale?: string }, ctx: ClientCtx) {
    if ((await this.settings.get<boolean>('chatbot.enabled')) === false)
      throw new ServiceUnavailableException('The assistant is currently switched off');
    const text = cleanUserText(input.message ?? '', MAX_MESSAGE_CHARS);
    if (!text) throw new BadRequestException('Message is empty');
    const [userCount, lastMinute] = await Promise.all([
      this.prisma.chatMessage.count({ where: { sessionId: s.id, role: 'USER' } }),
      this.prisma.chatMessage.count({
        where: { sessionId: s.id, role: 'USER', createdAt: { gt: new Date(Date.now() - 60_000) } },
      }),
    ]);
    if (userCount >= MAX_USER_MESSAGES_PER_SESSION)
      throw new HttpException(
        'This chat has reached its message limit. Please start a new chat or request a callback.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    if (lastMinute >= MAX_PER_MINUTE_PER_SESSION)
      throw new HttpException(
        'You are sending messages too quickly. Please wait a moment.',
        HttpStatus.TOO_MANY_REQUESTS,
      );
    this.bumpIp(ctx.ip, 'msgs', MAX_PER_IP_PER_DAY);

    const history = await this.history(s);
    const locale = 'en' as const; // English-only site, whatever locale the client sends
    const reply = await this.engine.answer({
      text,
      history,
      locale,
      budgetOk: await this.budgetOk(),
    });
    const stored = await this.persist(s, reply);
    this.mem.push(
      s.id,
      { role: 'user', content: reply.redactedUser },
      { role: 'assistant', content: reply.text },
    );
    await this.prisma.chatSession.update({
      where: { id: s.id },
      data: { lastAt: new Date(), expiresAt: new Date(Date.now() + SESSION_IDLE_MS) },
    });
    if (this.spend) this.spend.tokens += reply.tokensIn + reply.tokensOut;
    return {
      message: {
        id: stored.assistantId,
        userMessageId: stored.userId,
        role: 'ASSISTANT' as const,
        content: reply.text,
        citations: reply.citations,
        simulated: reply.simulated,
        model: reply.model,
        behaviour: reply.behaviour,
        flags: publicFlags(reply.flags),
        createdAt: stored.at,
      },
      actions: reply.actions,
      quickReplies: reply.quickReplies,
      piiWarning: reply.piiKinds.length > 0,
      transcriptSaved: !!s.consentRecordId,
    };
  }

  private async persist(s: SessionRow, r: EngineReply) {
    const save = !!s.consentRecordId;
    const enc = (v: string) => this.crypto.encrypt(save ? v : NOT_STORED);
    const [u, a] = await this.prisma.$transaction([
      this.prisma.chatMessage.create({
        data: {
          sessionId: s.id,
          role: 'USER',
          contentEncrypted: enc(r.redactedUser),
          guardrailFlags: (r.piiKinds.length
            ? { pii_redacted: r.piiKinds }
            : {}) as Prisma.InputJsonValue,
        },
      }),
      this.prisma.chatMessage.create({
        data: {
          sessionId: s.id,
          role: 'ASSISTANT',
          contentEncrypted: enc(r.text),
          citations: r.citations as unknown as Prisma.InputJsonValue,
          model: r.model,
          simulated: r.simulated,
          tokensIn: r.tokensIn,
          tokensOut: r.tokensOut,
          guardrailFlags: r.flags as Prisma.InputJsonValue,
        },
      }),
    ]);
    return { userId: u.id, assistantId: a.id, at: a.createdAt };
  }

  // ───────────────────────────── feedback ─────────────────────────────

  async feedback(s: SessionRow, input: { messageId: string; rating: 1 | -1; reason?: string }) {
    const m = await this.prisma.chatMessage.findFirst({
      where: { id: input.messageId, sessionId: s.id, role: 'ASSISTANT' },
      select: { id: true },
    });
    if (!m) throw new NotFoundException();
    const reason = input.reason ? redactPii(cleanUserText(input.reason, 300)).text : undefined;
    const existing = await this.prisma.chatFeedback.findFirst({ where: { messageId: m.id } });
    if (existing)
      await this.prisma.chatFeedback.update({
        where: { id: existing.id },
        data: { rating: input.rating, reason },
      });
    else
      await this.prisma.chatFeedback.create({
        data: { messageId: m.id, rating: input.rating, reason },
      });
    return { ok: true };
  }

  // ───────────────────────────── escalation ─────────────────────────────

  /**
   * "Talk to a human". The user types their own number into a form (it never passes through the model) and ticks the
   * callback consent; the callbacks module records the versioned consent and creates the request. No transcript is attached.
   */
  async escalate(
    s: SessionRow,
    input: {
      phone?: string;
      consent: boolean;
      reason?: string;
      topic?: string;
      language?: string;
      windowStart?: Date;
      windowEnd?: Date;
      note?: string;
    },
    ctx: ClientCtx,
  ) {
    if (!input.consent) throw new BadRequestException('Consent to be called is required');
    let phone = input.phone?.trim();
    if (!phone && s.customerId) {
      const c = await this.prisma.customer.findUnique({ where: { id: s.customerId } });
      if (c && !c.anonymizedAt) phone = this.pii.decrypt(c.phoneEncrypted);
    }
    if (!phone) throw new BadRequestException('A phone number is required');
    const topic = input.topic && CALLBACK_TOPICS.includes(input.topic) ? input.topic : 'OTHER';
    const note = `via chatbot ${s.publicId}${input.note ? `: ${redactPii(cleanUserText(input.note, 200)).text}` : ''}`;
    const view = await this.callbacks.create(
      {
        phone,
        language: input.language,
        windowStart: input.windowStart,
        windowEnd: input.windowEnd,
        topic,
        note,
      },
      s.customerId,
      ctx,
    );
    const cb = await this.prisma.callbackRequest.findUnique({
      where: { publicId: view.id },
      select: { id: true },
    });
    const reason = ESCALATION_REASONS.includes(input.reason as never)
      ? (input.reason as string)
      : 'USER_REQUEST';
    const esc = await this.prisma.chatEscalation.create({
      data: { sessionId: s.id, reason, callbackId: cb?.id ?? null, status: 'HANDED_OFF' },
    });
    await this.prisma.chatSession.update({ where: { id: s.id }, data: { status: 'ESCALATED' } });
    return { escalationId: esc.id, callback: view };
  }

  // ───────────────────────────── housekeeping ─────────────────────────────

  /** Marks idle sessions expired and deletes stored transcript rows of sessions expired for more than CHAT_RETENTION_DAYS. */
  async expireSessions(retentionDays = 30): Promise<{ expired: number; purgedMessages: number }> {
    const now = new Date();
    const exp = await this.prisma.chatSession.updateMany({
      where: { status: { in: ['ACTIVE', 'ESCALATED'] }, expiresAt: { lt: now } },
      data: { status: 'EXPIRED' },
    });
    const cutoff = new Date(now.getTime() - retentionDays * 86_400_000);
    const purged = await this.prisma.$transaction(async (tx) => {
      await tx.$executeRawUnsafe(`SET LOCAL app.retention_purge = 'on'`);
      return tx.chatMessage.deleteMany({
        where: { createdAt: { lt: cutoff }, session: { status: 'EXPIRED' } },
      });
    });
    return { expired: exp.count, purgedMessages: purged.count };
  }
}

/** Flags that are safe and useful for the client; internals (token counts, matched numbers) stay server-side. */
export function publicFlags(f: Record<string, unknown>): Record<string, boolean> {
  const out: Record<string, boolean> = {};
  for (const k of [
    'refused',
    'low_confidence',
    'out_of_scope',
    'injection_suspected',
    'pii_redacted',
    'budget_exhausted',
    'llm_unavailable',
    'sensitive_topic',
    'human_requested',
  ])
    if (f[k]) out[k] = true;
  return out;
}
