import {
  Body,
  Controller,
  Get,
  HttpCode,
  NotFoundException,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import {
  Equals,
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { Transform } from 'class-transformer';
import {
  ClientCtx,
  ClientInfo,
  CurrentUser,
  Public,
  RequirePermissions,
  UserTypes,
} from '../../common/decorators/auth.decorators';
import { AuthUser } from '../../common/types/auth-user';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { ComplaintStatus } from '../../generated/prisma/client';
import { COMPLAINT_CATEGORIES, ComplaintsService } from './complaints.service';
import { cxLimit } from './limits';

const PHONE = /^[+0-9][0-9 ()-]{7,17}$/;
const STATUSES: ComplaintStatus[] = [
  'OPEN',
  'ACKNOWLEDGED',
  'IN_PROGRESS',
  'ESCALATED',
  'RESOLVED',
  'CLOSED',
  'REJECTED',
];

class ComplaintBase {
  @IsIn(COMPLAINT_CATEGORIES as unknown as string[]) category!: string;
  @IsString() @Length(5, 160) subject!: string;
  @IsString() @Length(20, 4000) body!: string;
  @IsOptional() @IsString() @Matches(/^[a-z0-9-]{1,120}$/) productSlug?: string;
  @IsOptional() @IsString() @MaxLength(80) lenderId?: string;
}
class PublicComplaintDto extends ComplaintBase {
  @Matches(PHONE) phone!: string;
  /** Consent to keep and use the phone number for this complaint only. */
  @IsBoolean() @Equals(true, { message: 'Consent is required' }) consent!: boolean;
}
class CustomerComplaintDto extends ComplaintBase {
  @IsOptional() @IsString() @MaxLength(80) applicationId?: string;
}
class TrackDto {
  @IsString() @Matches(/^cmp_[a-z0-9]{12}$/) reference!: string;
  @Matches(PHONE) phone!: string;
}
class MessageDto {
  @IsString() @Length(2, 2000) body!: string;
}
class ReasonDto {
  @IsString() @Length(5, 1000) reason!: string;
}
class RatingDto {
  @Type(() => Number) @IsInt() @Min(1) @Max(5) rating!: number;
}
class AdminListQuery {
  @IsOptional() @IsIn(STATUSES) status?: ComplaintStatus;
  @IsOptional() @IsIn(COMPLAINT_CATEGORIES as unknown as string[]) category?: string;
  @IsOptional() @IsIn(['me', 'unassigned', 'any']) assigned?: 'me' | 'unassigned' | 'any';
  @IsOptional()
  @Transform(({ value }) => value === true || value === 'true')
  @IsBoolean()
  breached?: boolean;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}
class AssignDto {
  @IsOptional() @IsUUID() userId?: string;
}
class StatusDto {
  @IsIn(STATUSES) to!: ComplaintStatus;
  @IsOptional() @IsString() @MaxLength(4000) resolution?: string;
}
class NoteDto {
  @IsString() @Length(2, 2000) body!: string;
  @IsOptional() @IsBoolean() customerVisible?: boolean;
}

@ApiTags('complaints-public')
@Controller({ path: 'complaints', version: '1' })
export class PublicComplaintsController {
  constructor(private readonly svc: ComplaintsService) {}

  /** Categories, SLA, reopening window and (when appointed) the grievance officer. No personal data. */
  @Public()
  @Get('meta')
  async meta() {
    return { data: await this.svc.meta() };
  }

  /** Aggregates only, from the daily rollup. Never anything per customer or per complaint. */
  @Public()
  @Get('transparency')
  async transparency() {
    return { data: await this.svc.transparency() };
  }

  /** Anyone with a phone number may file; consent is mandatory; rate limited per IP and per number. */
  @Public()
  @Post()
  @HttpCode(201)
  @Throttle({ default: { limit: cxLimit(5), ttl: 60_000 } })
  async create(@Body() dto: PublicComplaintDto, @ClientInfo() ci: ClientCtx) {
    return {
      data: await this.svc.create(
        {
          category: dto.category,
          subject: dto.subject,
          body: dto.body,
          productSlug: dto.productSlug,
          lenderId: dto.lenderId,
          phone: dto.phone,
        },
        null,
        ci,
      ),
    };
  }

  /** The reference AND the phone used when filing must both match; otherwise 404. */
  @Public()
  @Post('track')
  @HttpCode(200)
  @Throttle({ default: { limit: cxLimit(10), ttl: 60_000 } })
  async track(@Body() dto: TrackDto) {
    return { data: await this.svc.track(dto.reference, dto.phone) };
  }
}

@ApiTags('complaints-customer')
@ApiBearerAuth()
@UserTypes('CUSTOMER')
@Controller({ path: 'me/complaints', version: '1' })
export class MeComplaintsController {
  constructor(
    private readonly svc: ComplaintsService,
    private readonly prisma: PrismaService,
  ) {}

  @Get()
  async list(@CurrentUser() u: AuthUser) {
    return { data: await this.svc.mine(u.id) };
  }

  @Post()
  @HttpCode(201)
  @Throttle({ default: { limit: cxLimit(5), ttl: 3_600_000 } })
  async create(
    @Body() dto: CustomerComplaintDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    const c = await this.prisma.customer.findUnique({ where: { userId: u.id } });
    if (!c || c.anonymizedAt) throw new NotFoundException();
    return { data: await this.svc.create(dto, { id: c.id, userId: u.id }, ci) };
  }

  @Get(':id')
  async detail(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return { data: await this.svc.detail(u.id, id) };
  }

  @Post(':id/messages')
  @HttpCode(201)
  @Throttle({ default: { limit: cxLimit(20), ttl: 3_600_000 } })
  async message(
    @Param('id') id: string,
    @Body() dto: MessageDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    await this.svc.addMessage(u.id, id, dto.body, ci);
    return { data: { ok: true } };
  }

  @Post(':id/reopen')
  @HttpCode(200)
  async reopen(
    @Param('id') id: string,
    @Body() dto: ReasonDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    await this.svc.reopen(u.id, id, dto.reason, ci);
    return { data: { ok: true } };
  }

  @Post(':id/escalate')
  @HttpCode(200)
  async escalate(
    @Param('id') id: string,
    @Body() dto: ReasonDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    await this.svc.customerEscalate(u.id, id, dto.reason, ci);
    return { data: { ok: true } };
  }

  @Post(':id/rating')
  @HttpCode(200)
  async rate(
    @Param('id') id: string,
    @Body() dto: RatingDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    await this.svc.rate(u.id, id, dto.rating, ci);
    return { data: { ok: true } };
  }
}

@ApiTags('complaints-admin')
@ApiBearerAuth()
@RequirePermissions('complaints:manage')
@Controller({ path: 'admin/complaints', version: '1' })
export class ComplaintsAdminController {
  constructor(private readonly svc: ComplaintsService) {}

  @Get()
  async list(@Query() q: AdminListQuery, @CurrentUser() u: AuthUser) {
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 25;
    const r = await this.svc.adminList({ ...q, page, pageSize }, u.id);
    return { data: r.items, meta: { page, pageSize, total: r.total } };
  }

  @Get('summary')
  async summary() {
    return { data: await this.svc.queueSummary() };
  }

  @Get(':id')
  async detail(@Param('id') id: string, @CurrentUser() u: AuthUser, @ClientInfo() ci: ClientCtx) {
    return { data: await this.svc.adminDetail(id, u.id, ci) };
  }

  @Post(':id/reveal-contact')
  @HttpCode(200)
  async reveal(@Param('id') id: string, @CurrentUser() u: AuthUser, @ClientInfo() ci: ClientCtx) {
    return { data: await this.svc.revealContact(id, u.id, ci) };
  }

  @Post(':id/assign')
  @HttpCode(200)
  async assign(
    @Param('id') id: string,
    @Body() dto: AssignDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    await this.svc.assign(id, u.id, dto.userId, ci);
    return { data: { ok: true } };
  }

  @Post(':id/status')
  @HttpCode(200)
  async status(
    @Param('id') id: string,
    @Body() dto: StatusDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    await this.svc.setStatus(id, u.id, dto.to, dto.resolution, ci);
    return { data: { ok: true } };
  }

  @Post(':id/notes')
  @HttpCode(201)
  async note(
    @Param('id') id: string,
    @Body() dto: NoteDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    await this.svc.addNote(id, u.id, dto.body, dto.customerVisible ?? false, ci);
    return { data: { ok: true } };
  }

  @Post(':id/escalate')
  @HttpCode(200)
  async escalate(
    @Param('id') id: string,
    @Body() dto: ReasonDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    await this.svc.staffEscalate(id, u.id, dto.reason, ci);
    return { data: { ok: true } };
  }
}
