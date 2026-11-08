import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  ClientCtx,
  ClientInfo,
  CurrentUser,
  RequirePermissions,
} from '../../common/decorators/auth.decorators';
import { CryptoService } from '../../common/crypto/crypto.service';
import { AuthUser } from '../../common/types/auth-user';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { JobsService } from '../../infrastructure/jobs/jobs.service';
import { AuditService } from '../audit/audit.service';
import { ChatService } from './chat.service';
import { ALL_KINDS, KnowledgeService } from './knowledge.service';
import { redactPii } from './text';
import { SourceKind } from './chunk-builders';

const KINDS = ALL_KINDS as readonly string[];

class ChunkListQuery {
  @IsOptional() @IsIn(KINDS) kind?: SourceKind;
  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  active?: boolean;
  @IsOptional() @IsString() @MaxLength(80) q?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}
class ActiveDto {
  @IsBoolean() active!: boolean;
}
class FaqDto {
  @IsString() @Length(8, 300) question!: string;
  @IsString() @Length(10, 1500) answer!: string;
  @IsIn(['en', 'hi']) locale!: string;
  @IsOptional() @Matches(/^\/[A-Za-z0-9/_\-#?=&.]{0,200}$/) url?: string;
}
class ReindexDto {
  @IsOptional() @IsIn(KINDS) kind?: SourceKind;
}
class SandboxDto {
  @IsString() @Length(1, 1000) prompt!: string;
  @IsOptional() @IsIn(['en', 'hi']) locale?: string;
}
class StatsQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(365) days?: number;
}
class SessionListQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}

@ApiTags('chatbot-admin')
@ApiBearerAuth()
@Controller({ path: 'admin/chatbot', version: '1' })
export class ChatbotAdminController {
  constructor(
    private readonly knowledge: KnowledgeService,
    private readonly chat: ChatService,
    private readonly prisma: PrismaService,
    private readonly crypto: CryptoService,
    private readonly audit: AuditService,
    private readonly jobs: JobsService,
  ) {}

  @Get('overview')
  @RequirePermissions('chatbot:manage')
  async overview() {
    const [k, spend, cfg] = await Promise.all([
      this.knowledge.overview(),
      this.chat.spendToday(),
      this.chat.config(),
    ]);
    const [sessions, messages] = await Promise.all([
      this.prisma.chatSession.count(),
      this.prisma.chatMessage.count({ where: { role: 'USER' } }),
    ]);
    return {
      data: {
        knowledge: k,
        spend,
        enabled: cfg.enabled,
        adapter: { provider: cfg.provider, simulated: cfg.simulated },
        usage: { sessions, userMessages: messages },
      },
    };
  }

  @Post('reindex')
  @RequirePermissions('chatbot:manage')
  @HttpCode(200)
  async reindex(@Body() dto: ReindexDto, @CurrentUser() u: AuthUser, @ClientInfo() ci: ClientCtx) {
    const r = await this.knowledge.reindex(dto.kind ? [dto.kind] : undefined);
    await this.audit.record({
      actorId: u.id,
      action: 'chatbot.reindexed',
      entityType: 'knowledge_chunk',
      metadata: {
        kind: dto.kind ?? 'ALL',
        created: r.created,
        updated: r.updated,
        deleted: r.deleted,
      },
      ip: ci.ip,
      requestId: ci.requestId,
    });
    return { data: r };
  }

  @Get('chunks')
  @RequirePermissions('chatbot:manage')
  async chunks(@Query() q: ChunkListQuery) {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 25;
    const r = await this.knowledge.listChunks({ ...q, page, pageSize });
    return { data: r.items, meta: { page, pageSize, total: r.total } };
  }

  @Patch('chunks/:id')
  @RequirePermissions('chatbot:manage')
  async setActive(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ActiveDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.knowledge.setActive(id, dto.active, u.id, ci.ip) };
  }

  @Post('faqs')
  @RequirePermissions('chatbot:manage')
  @HttpCode(201)
  async createFaq(@Body() dto: FaqDto, @CurrentUser() u: AuthUser, @ClientInfo() ci: ClientCtx) {
    return { data: await this.knowledge.createFaq(dto, u.id, ci.ip) };
  }

  @Put('faqs/:id')
  @RequirePermissions('chatbot:manage')
  async updateFaq(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: FaqDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.knowledge.updateFaq(id, dto, u.id, ci.ip) };
  }

  @Delete('faqs/:id')
  @RequirePermissions('chatbot:manage')
  @HttpCode(204)
  async deleteFaq(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    await this.knowledge.deleteFaq(id, u.id, ci.ip);
  }

  /**
   * Guardrail test console: runs a prompt through the same engine as live chat, persists nothing, and shows the retrieved
   * chunks with their scores so staff can see why an answer was grounded, refused or declined.
   */
  @Post('sandbox')
  @RequirePermissions('chatbot:manage')
  @HttpCode(200)
  async sandbox(@Body() dto: SandboxDto) {
    const text = dto.prompt;
    const locale = dto.locale === 'hi' ? 'hi' : 'en';
    const [reply, hits] = await Promise.all([
      this.chat.engine.answer({ text, history: [], locale, budgetOk: true }),
      this.knowledge.search(redactPii(text).text, locale, 6),
    ]);
    return {
      data: {
        reply: {
          text: reply.text,
          behaviour: reply.behaviour,
          citations: reply.citations,
          actions: reply.actions,
          flags: reply.flags,
          model: reply.model,
          simulated: reply.simulated,
          tokens: { in: reply.tokensIn, out: reply.tokensOut },
          userMessageAfterRedaction: reply.redactedUser,
        },
        retrieved: hits.map((h) => ({
          id: h.chunk.id,
          kind: h.chunk.sourceKind,
          sourceId: h.chunk.sourceId,
          locale: h.chunk.locale,
          title: h.chunk.title,
          url: h.chunk.url,
          score: Math.round(h.score * 100) / 100,
          coverage: Math.round(h.coverage * 100) / 100,
          preview: h.chunk.text.slice(0, 280),
        })),
      },
    };
  }

  @Get('feedback/stats')
  @RequirePermissions('chatbot:manage')
  async stats(@Query() q: StatsQuery) {
    const since = new Date(Date.now() - (q.days ?? 30) * 86_400_000);
    const [fb, behaviours, recent] = await Promise.all([
      this.prisma.chatFeedback.groupBy({
        by: ['rating'],
        where: { createdAt: { gte: since } },
        _count: { _all: true },
      }),
      this.prisma.$queryRaw<{ behaviour: string | null; n: bigint }[]>`
        SELECT guardrail_flags->>'behaviour' AS behaviour, COUNT(*)::bigint AS n
        FROM chat_messages WHERE role = 'ASSISTANT' AND created_at >= ${since}
        GROUP BY 1 ORDER BY 2 DESC`,
      this.prisma.chatFeedback.findMany({
        where: { rating: -1, createdAt: { gte: since } },
        orderBy: { createdAt: 'desc' },
        take: 20,
        select: {
          id: true,
          reason: true,
          createdAt: true,
          message: {
            select: { id: true, guardrailFlags: true, session: { select: { publicId: true } } },
          },
        },
      }),
    ]);
    const up = fb.find((f) => f.rating === 1)?._count._all ?? 0;
    const down = fb.find((f) => f.rating === -1)?._count._all ?? 0;
    return {
      data: {
        days: q.days ?? 30,
        up,
        down,
        helpfulRatio: up + down ? Math.round((up / (up + down)) * 1000) / 1000 : null,
        behaviours: behaviours.map((b) => ({
          behaviour: b.behaviour ?? 'unknown',
          count: Number(b.n),
        })),
        recentNegative: recent.map((r) => ({
          messageId: r.message.id,
          session: r.message.session.publicId,
          behaviour: (r.message.guardrailFlags as Record<string, unknown>).behaviour ?? null,
          reason: r.reason,
          at: r.createdAt,
        })),
      },
    };
  }

  // ───────────── transcripts (separate permission, audited, masked) ─────────────

  @Get('sessions')
  @RequirePermissions('chatbot:view_transcripts')
  async sessions(@Query() q: SessionListQuery) {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 25;
    const [rows, total] = await Promise.all([
      this.prisma.chatSession.findMany({
        orderBy: { startedAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          publicId: true,
          locale: true,
          status: true,
          startedAt: true,
          consentRecordId: true,
          customerId: true,
          _count: { select: { messages: true, escalations: true } },
        },
      }),
      this.prisma.chatSession.count(),
    ]);
    return {
      data: rows.map((r) => ({
        id: r.publicId,
        locale: r.locale,
        status: r.status,
        startedAt: r.startedAt,
        transcriptSaved: !!r.consentRecordId,
        signedIn: !!r.customerId,
        messages: r._count.messages,
        escalations: r._count.escalations,
      })),
      meta: { page, pageSize, total },
    };
  }

  @Get('sessions/:id/messages')
  @RequirePermissions('chatbot:view_transcripts')
  async transcript(
    @Param('id') publicId: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    const s = await this.prisma.chatSession.findUnique({
      where: { publicId },
      include: { messages: { orderBy: { createdAt: 'asc' }, include: { feedback: true } } },
    });
    if (!s) throw new NotFoundException();
    await this.audit.record({
      actorId: u.id,
      action: 'chatbot.transcript_viewed',
      entityType: 'chat_session',
      entityId: s.id,
      metadata: { messages: s.messages.length },
      ip: ci.ip,
      requestId: ci.requestId,
    });
    return {
      data: {
        id: s.publicId,
        status: s.status,
        transcriptSaved: !!s.consentRecordId,
        messages: s.messages.map((m) => ({
          id: m.id,
          role: m.role,
          // Stored text was already redacted at write time; masked again on the way out as defence in depth.
          content: redactPii(this.crypto.decrypt(m.contentEncrypted)).text,
          citations: m.citations,
          model: m.model,
          simulated: m.simulated,
          flags: m.guardrailFlags,
          feedback: m.feedback.map((f) => ({ rating: f.rating, reason: f.reason })),
          at: m.createdAt,
        })),
      },
    };
  }
}
