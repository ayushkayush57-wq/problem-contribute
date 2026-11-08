import { Body, Controller, Delete, Get, Headers, HttpCode, Param, Post, Req } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { JwtService } from '@nestjs/jwt';
import { Throttle } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import {
  Equals,
  IsBoolean,
  IsDate,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  MinLength,
} from 'class-validator';
import type { Request } from 'express';
import { ClientCtx, ClientInfo, Public } from '../../common/decorators/auth.decorators';
import { AccessTokenClaims } from '../../common/types/auth-user';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { CALLBACK_LANGUAGES, CALLBACK_TOPICS } from '../cx/callbacks.service';
import { ChatService, ESCALATION_REASONS, MAX_MESSAGE_CHARS } from './chat.service';

/** Per-route chat limits; THROTTLE_CHAT_PER_MINUTE overrides all of them (tests, load tests). */
const chatLimit =
  (n: number): (() => number) =>
  () =>
    Number(process.env.THROTTLE_CHAT_PER_MINUTE ?? n);

const PHONE = /^[+0-9][0-9 ()-]{7,17}$/;

class CreateSessionDto {
  @IsOptional() @IsIn(['en', 'hi']) locale?: string;
  /** Opt in to saving the (masked) transcript. Default: nothing is stored. */
  @IsOptional() @IsBoolean() transcriptConsent?: boolean;
}
class SendMessageDto {
  @IsString() @MinLength(1) @MaxLength(MAX_MESSAGE_CHARS) message!: string;
  @IsOptional() @IsIn(['en', 'hi']) locale?: string;
}
class ConsentDto {
  @IsBoolean() granted!: boolean;
}
class FeedbackDto {
  @IsUUID() messageId!: string;
  @IsInt() @IsIn([1, -1]) rating!: 1 | -1;
  @IsOptional() @IsString() @MaxLength(300) reason?: string;
}
class EscalateDto {
  /** Optional for signed-in customers (their number on file is used). Typed by the user into a form, never via the model. */
  @IsOptional() @Matches(PHONE) phone?: string;
  @IsBoolean() @Equals(true, { message: 'Consent to be called is required' }) consent!: boolean;
  @IsOptional() @IsIn([...ESCALATION_REASONS]) reason?: string;
  @IsOptional() @IsIn(CALLBACK_TOPICS) topic?: string;
  @IsOptional() @IsIn(CALLBACK_LANGUAGES) language?: string;
  @IsOptional() @Type(() => Date) @IsDate() windowStart?: Date;
  @IsOptional() @Type(() => Date) @IsDate() windowEnd?: Date;
  @IsOptional() @IsString() @MaxLength(200) note?: string;
}
class SessionParam {
  @Matches(/^cht_[a-z0-9]{12}$/) id!: string;
}

/**
 * Public chat API. Anonymous visitors own a session through an unguessable token (only its sha256 is stored) sent as
 * `X-Chat-Token`; a signed-in customer's bearer token, if present, only links the session to them. Everything is rate
 * limited per IP (throttler), per session and per day (service).
 */
@ApiTags('chatbot')
@Public()
@Controller({ path: 'chat', version: '1' })
export class ChatController {
  constructor(
    private readonly chat: ChatService,
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  /** Best-effort: a valid CUSTOMER bearer token links the session to that customer; anything else is anonymous. */
  private async optionalCustomerId(req: Request): Promise<string | null> {
    const h = req.headers.authorization;
    if (!h?.startsWith('Bearer ')) return null;
    try {
      const claims = await this.jwt.verifyAsync<AccessTokenClaims>(h.slice(7), {
        algorithms: ['HS256'],
      });
      if (claims.use !== 'access' || claims.typ !== 'CUSTOMER') return null;
      const s = await this.prisma.userSession.findUnique({
        where: { id: claims.sid },
        select: {
          revokedAt: true,
          expiresAt: true,
          userId: true,
          user: { select: { status: true } },
        },
      });
      if (
        !s ||
        s.userId !== claims.sub ||
        s.revokedAt ||
        s.expiresAt < new Date() ||
        s.user.status !== 'ACTIVE'
      )
        return null;
      const c = await this.prisma.customer.findUnique({
        where: { userId: claims.sub },
        select: { id: true, anonymizedAt: true },
      });
      return c && !c.anonymizedAt ? c.id : null;
    } catch {
      return null;
    }
  }

  @Get('config')
  @Throttle({ default: { limit: chatLimit(60), ttl: 60_000 } })
  async config() {
    return { data: await this.chat.config() };
  }

  @Post('sessions')
  @HttpCode(201)
  @Throttle({ default: { limit: chatLimit(10), ttl: 60_000 } })
  async create(@Body() dto: CreateSessionDto, @Req() req: Request, @ClientInfo() ci: ClientCtx) {
    return { data: await this.chat.createSession(dto, await this.optionalCustomerId(req), ci) };
  }

  @Post('sessions/:id/messages')
  @HttpCode(200)
  @Throttle({ default: { limit: chatLimit(20), ttl: 60_000 } })
  async send(
    @Param() p: SessionParam,
    @Headers('x-chat-token') token: string | undefined,
    @Body() dto: SendMessageDto,
    @ClientInfo() ci: ClientCtx,
  ) {
    const s = await this.chat.authorize(p.id, token);
    return { data: await this.chat.send(s, dto, ci) };
  }

  @Post('sessions/:id/consent')
  @HttpCode(200)
  @Throttle({ default: { limit: chatLimit(10), ttl: 60_000 } })
  async consent(
    @Param() p: SessionParam,
    @Headers('x-chat-token') token: string | undefined,
    @Body() dto: ConsentDto,
    @ClientInfo() ci: ClientCtx,
  ) {
    return {
      data: await this.chat.setTranscriptConsent(
        await this.chat.authorize(p.id, token),
        dto.granted,
        ci,
      ),
    };
  }

  @Post('sessions/:id/feedback')
  @HttpCode(200)
  @Throttle({ default: { limit: chatLimit(30), ttl: 60_000 } })
  async feedback(
    @Param() p: SessionParam,
    @Headers('x-chat-token') token: string | undefined,
    @Body() dto: FeedbackDto,
  ) {
    return { data: await this.chat.feedback(await this.chat.authorize(p.id, token), dto) };
  }

  @Post('sessions/:id/escalate')
  @HttpCode(201)
  @Throttle({ default: { limit: chatLimit(5), ttl: 60_000 } })
  async escalate(
    @Param() p: SessionParam,
    @Headers('x-chat-token') token: string | undefined,
    @Body() dto: EscalateDto,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.chat.escalate(await this.chat.authorize(p.id, token), dto, ci) };
  }

  @Delete('sessions/:id')
  @HttpCode(204)
  @Throttle({ default: { limit: chatLimit(10), ttl: 60_000 } })
  async close(@Param() p: SessionParam, @Headers('x-chat-token') token: string | undefined) {
    await this.chat.closeSession(await this.chat.authorize(p.id, token));
  }
}
