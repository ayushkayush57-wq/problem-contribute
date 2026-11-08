import { Body, Controller, Get, HttpCode, Param, Post, Query } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsString, Length } from 'class-validator';
import {
  ClientCtx,
  ClientInfo,
  CurrentUser,
  UserTypes,
} from '../../common/decorators/auth.decorators';
import { AuthUser } from '../../common/types/auth-user';
import { ReviewsService } from '../cx/reviews.service';
import { PartnerContextService } from './partner-context.service';
import { PageQuery } from './partner-portal.controller';

class ReplyBodyDto {
  @IsString() @Length(10, 1000) body!: string;
}

/**
 * Replies to reviews and answers to product questions, scoped by the partner derived from the TOKEN. Nothing a partner
 * writes is public until staff with reviews:moderate approve it. VIEWER members are read-only.
 */
@ApiTags('partner-portal')
@ApiBearerAuth()
@UserTypes('PARTNER')
@Controller({ path: 'partner', version: '1' })
export class PartnerReviewsController {
  constructor(
    private readonly ctxSvc: PartnerContextService,
    private readonly reviews: ReviewsService,
  ) {}

  @Get('reviews')
  async list(@Query() q: PageQuery, @CurrentUser() u: AuthUser) {
    const c = await this.ctxSvc.resolve(u.id);
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 20;
    const r = await this.reviews.partnerReviews(c.partnerId, page, pageSize);
    return { data: r.items, meta: { page, pageSize, total: r.total, partner: c.partnerName } };
  }

  @Post('reviews/:id/reply')
  @HttpCode(201)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async reply(
    @Param('id') id: string,
    @Body() dto: ReplyBodyDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    const c = await this.ctxSvc.resolve(u.id);
    this.ctxSvc.requireWrite(c);
    return {
      data: await this.reviews.partnerReply({ id: c.partnerId, userId: u.id }, id, dto.body, ci),
    };
  }

  @Get('questions')
  async questions(@Query() q: PageQuery, @CurrentUser() u: AuthUser) {
    const c = await this.ctxSvc.resolve(u.id);
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 20;
    const r = await this.reviews.partnerQuestions(c.partnerId, page, pageSize);
    return { data: r.items, meta: { page, pageSize, total: r.total, partner: c.partnerName } };
  }

  @Post('questions/:id/answers')
  @HttpCode(201)
  @Throttle({ default: { limit: 20, ttl: 60_000 } })
  async answer(
    @Param('id') id: string,
    @Body() dto: ReplyBodyDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    const c = await this.ctxSvc.resolve(u.id);
    this.ctxSvc.requireWrite(c);
    return {
      data: await this.reviews.partnerAnswer({ id: c.partnerId, userId: u.id }, id, dto.body, ci),
    };
  }
}
