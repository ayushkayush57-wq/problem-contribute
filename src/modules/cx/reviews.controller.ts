import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import {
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
  Public,
  RequirePermissions,
  UserTypes,
} from '../../common/decorators/auth.decorators';
import { AuthUser } from '../../common/types/auth-user';
import { cxLimit } from './limits';
import { ReviewSort, ReviewsService } from './reviews.service';

class PageQuery {
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(50) pageSize?: number;
  @IsOptional() @IsIn(['recent', 'highest', 'lowest', 'helpful']) sort?: ReviewSort;
}
class CreateReviewDto {
  @IsOptional() @IsString() @Matches(/^[a-z0-9-]{1,120}$/) productSlug?: string;
  @IsOptional() @IsString() @MaxLength(80) lenderId?: string;
  @Type(() => Number) @IsInt() @Min(1) @Max(5) rating!: number;
  @IsOptional() @IsString() @MaxLength(120) title?: string;
  @IsString() @Length(20, 2000) body!: string;
}
class AskDto {
  @IsString() @Length(10, 500) body!: string;
}
class AdminListQuery extends PageQuery {
  @IsOptional() @IsIn(['PENDING', 'APPROVED', 'REJECTED']) status?:
    'PENDING' | 'APPROVED' | 'REJECTED';
}
class RejectDto {
  @IsString() @Length(5, 300) reason!: string;
}
class OptionalReasonDto {
  @IsOptional() @IsString() @Length(5, 300) reason?: string;
}
class VotedQuery {
  @IsString() @Matches(/^[a-z0-9_,]{1,700}$/) ids!: string;
}
class ReplyDto {
  @IsString() @Length(5, 1000) body!: string;
}
class AnswerDto {
  @IsString() @Length(5, 1500) body!: string;
}

@ApiTags('reviews-public')
@Controller({ version: '1' })
export class PublicReviewsController {
  constructor(private readonly svc: ReviewsService) {}

  /** Approved reviews only; the summary is computed from those same rows. */
  @Public()
  @Get('products/:slug/reviews')
  async product(@Param('slug') slug: string, @Query() q: PageQuery) {
    const r = await this.svc.forProduct(slug, q.page ?? 1, q.pageSize ?? 10, q.sort ?? 'recent');
    return { data: { summary: r.summary, items: r.items }, meta: r.meta };
  }

  @Public()
  @Get('lenders/:lender/reviews')
  async lender(@Param('lender') lender: string, @Query() q: PageQuery) {
    const r = await this.svc.forLender(lender, q.page ?? 1, q.pageSize ?? 10, q.sort ?? 'recent');
    return { data: { lender: r.lender, summary: r.summary, items: r.items }, meta: r.meta };
  }

  @Public()
  @Get('products/:slug/questions')
  async questions(@Param('slug') slug: string, @Query() q: PageQuery) {
    const r = await this.svc.questionsFor(slug, q.page ?? 1, q.pageSize ?? 10);
    return { data: r.items, meta: r.meta };
  }
}

@ApiTags('reviews-customer')
@ApiBearerAuth()
@UserTypes('CUSTOMER')
@Controller({ version: '1' })
export class MeReviewsController {
  constructor(private readonly svc: ReviewsService) {}

  @Post('me/reviews')
  @HttpCode(201)
  @Throttle({ default: { limit: cxLimit(5), ttl: 3_600_000 } })
  async create(
    @Body() dto: CreateReviewDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.svc.create(u.id, dto, ci) };
  }

  @Get('me/reviews')
  async mine(@CurrentUser() u: AuthUser) {
    return { data: await this.svc.mine(u.id) };
  }

  @Get('me/reviews/eligible')
  async eligible(@CurrentUser() u: AuthUser) {
    return { data: await this.svc.eligible(u.id) };
  }

  /** Public ids of the given reviews that this customer has marked helpful (drives the toggle state). */
  @Get('me/reviews/helpful-votes')
  async myHelpful(@Query() q: VotedQuery, @CurrentUser() u: AuthUser) {
    const ids = q.ids.split(',').filter(Boolean);
    return { data: await this.svc.myHelpful(u.id, ids) };
  }

  /** Idempotent: one vote per customer, not on your own review. 404 unless the review is published. */
  @Post('me/reviews/:id/helpful')
  @HttpCode(200)
  @Throttle({ default: { limit: cxLimit(30), ttl: 60_000 } })
  async helpful(@Param('id') id: string, @CurrentUser() u: AuthUser, @ClientInfo() ci: ClientCtx) {
    return { data: await this.svc.setHelpful(u.id, id, true, ci) };
  }

  @Delete('me/reviews/:id/helpful')
  @Throttle({ default: { limit: cxLimit(30), ttl: 60_000 } })
  async unhelpful(
    @Param('id') id: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.svc.setHelpful(u.id, id, false, ci) };
  }

  /** Asking needs a signed-in (OTP-verified) customer; rate limited and moderated before it is public. */
  @Post('products/:slug/questions')
  @HttpCode(201)
  @Throttle({ default: { limit: cxLimit(5), ttl: 3_600_000 } })
  async ask(
    @Param('slug') slug: string,
    @Body() dto: AskDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.svc.ask(u.id, slug, dto.body, ci) };
  }
}

@ApiTags('reviews-admin')
@ApiBearerAuth()
@RequirePermissions('reviews:moderate')
@Controller({ path: 'admin', version: '1' })
export class ReviewsAdminController {
  constructor(private readonly svc: ReviewsService) {}

  @Get('reviews')
  async reviews(@Query() q: AdminListQuery) {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 25;
    const r = await this.svc.adminList(q.status, page, pageSize);
    return { data: r.items, meta: { page, pageSize, total: r.total } };
  }

  @Post('reviews/:id/approve')
  @HttpCode(200)
  async approve(@Param('id') id: string, @CurrentUser() u: AuthUser, @ClientInfo() ci: ClientCtx) {
    await this.svc.decide(id, u.id, 'APPROVED', undefined, ci);
    return { data: { ok: true } };
  }

  @Post('reviews/:id/reject')
  @HttpCode(200)
  async reject(
    @Param('id') id: string,
    @Body() dto: RejectDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    await this.svc.decide(id, u.id, 'REJECTED', dto.reason, ci);
    return { data: { ok: true } };
  }

  /** Reply on behalf of the lender/insurer (partner portal replies arrive with the portal). */
  @Post('reviews/:id/reply')
  @HttpCode(200)
  async reply(
    @Param('id') id: string,
    @Body() dto: ReplyDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    await this.svc.reply(id, u.id, dto.body, ci);
    return { data: { ok: true } };
  }

  /** Publishes a lender/insurer reply submitted from the partner portal. */
  @Post('reviews/:id/reply/approve')
  @HttpCode(200)
  async approveReply(
    @Param('id') id: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    await this.svc.decideReply(id, u.id, 'APPROVED', undefined, ci);
    return { data: { ok: true } };
  }

  @Post('reviews/:id/reply/reject')
  @HttpCode(200)
  async rejectReply(
    @Param('id') id: string,
    @Body() dto: OptionalReasonDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    await this.svc.decideReply(id, u.id, 'REJECTED', dto.reason, ci);
    return { data: { ok: true } };
  }

  @Get('questions')
  async questions(@Query() q: AdminListQuery) {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 25;
    const r = await this.svc.adminQuestions(q.status, page, pageSize);
    return { data: r.items, meta: { page, pageSize, total: r.total } };
  }

  @Post('questions/:id/approve')
  @HttpCode(200)
  async approveQ(@Param('id') id: string, @CurrentUser() u: AuthUser, @ClientInfo() ci: ClientCtx) {
    await this.svc.moderateQuestion(id, u.id, 'APPROVED', ci);
    return { data: { ok: true } };
  }

  @Post('questions/:id/reject')
  @HttpCode(200)
  async rejectQ(@Param('id') id: string, @CurrentUser() u: AuthUser, @ClientInfo() ci: ClientCtx) {
    await this.svc.moderateQuestion(id, u.id, 'REJECTED', ci);
    return { data: { ok: true } };
  }

  @Post('questions/:id/answers')
  @HttpCode(201)
  async answer(
    @Param('id') id: string,
    @Body() dto: AnswerDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.svc.answer(id, u.id, dto.body, ci) };
  }

  @Post('answers/:id/approve')
  @HttpCode(200)
  async approveA(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    await this.svc.moderateAnswer(id, u.id, 'APPROVED', ci);
    return { data: { ok: true } };
  }

  @Post('answers/:id/reject')
  @HttpCode(200)
  async rejectA(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    await this.svc.moderateAnswer(id, u.id, 'REJECTED', ci);
    return { data: { ok: true } };
  }
}
