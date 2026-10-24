import {
  BadRequestException,
  Body,
  Controller,
  ForbiddenException,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsDate,
  IsEmail,
  IsEnum,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  ClientCtx,
  ClientInfo,
  CurrentUser,
  Public,
  RequirePermissions,
  RequireStepUp,
} from '../../common/decorators/auth.decorators';
import { AuthUser } from '../../common/types/auth-user';
import { LeadStatus, Vertical } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AssignmentService, RuleConditions } from './assignment.service';
import { PartnerRoutingService } from './partner-routing.service';
import { LeadsService } from './leads.service';

const limit = (): number => Number(process.env.THROTTLE_LEAD_PER_MINUTE ?? 20);
const PHONE = /^[+0-9][0-9 ()-]{7,17}$/;

class ConsentItem {
  @Matches(/^[A-Z][A-Z0-9_]{2,60}$/) purpose!: string;
  @IsInt() @Min(1) version!: number;
  @IsBoolean() granted!: boolean;
}
export class CreateLeadDto {
  @IsOptional() @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/) productSlug?: string;
  @IsOptional() @Matches(/^[a-z][a-z0-9_]{1,50}$/) categoryKey?: string;
  @IsString() @Length(2, 100) name!: string;
  @Matches(PHONE) phone!: string;
  @IsOptional() @IsEmail() @MaxLength(254) email?: string;
  @IsOptional() @IsString() @Length(2, 80) city?: string;
  @IsOptional() @IsInt() @Min(1) @Max(1_000_000_000_000) requestedAmountMinor?: number;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(6)
  @ValidateNested({ each: true })
  @Type(() => ConsentItem)
  consents!: ConsentItem[];
  /** Opaque click id issued by our redirect; resolved server-side (never trusted for money). */
  @IsOptional() @Matches(/^[A-Za-z0-9_-]{6,64}$/) clickId?: string;
  @IsOptional() @Matches(/^[A-Za-z0-9_-]{3,32}$/) promoCode?: string;
  @IsOptional() @Matches(/^\/[A-Za-z0-9\-._~/%]{0,200}$/) landingPage?: string;
}

class ListQuery {
  @IsOptional()
  @Transform(({ value }) => (typeof value === 'string' ? value.split(',') : value))
  @IsArray()
  @IsEnum(LeadStatus, { each: true })
  status?: LeadStatus[];
  @IsOptional() @IsEnum(Vertical) vertical?: Vertical;
  @IsOptional() @IsString() @MaxLength(60) category?: string;
  @IsOptional() @IsString() @MaxLength(30) source?: string;
  @IsOptional() @IsUUID() publisherId?: string;
  @IsOptional() @IsUUID() assignedUserId?: string;
  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  unassigned?: boolean;
  @IsOptional()
  @Transform(({ value }) => value === 'true' || value === true)
  @IsBoolean()
  slaBreached?: boolean;
  @IsOptional() @Type(() => Date) @IsDate() from?: Date;
  @IsOptional() @Type(() => Date) @IsDate() to?: Date;
  @IsOptional() @IsString() @MaxLength(100) q?: string;
  @IsOptional() @IsIn(['newest', 'oldest', 'followup', 'priority']) sort?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}
class StatusDto {
  @IsEnum(LeadStatus) to!: LeadStatus;
  @IsOptional() @IsString() @Length(3, 300) reason?: string;
  @IsOptional() @IsString() @MaxLength(500) evidence?: string;
}
class NoteDto {
  @IsString() @Length(1, 2000) body!: string;
}
class ContactDto {
  @IsIn(['CALL', 'SMS', 'WHATSAPP', 'EMAIL']) channel!: string;
  @IsIn(['CONNECTED', 'NO_ANSWER', 'WRONG_NUMBER', 'CALL_BACK', 'NOT_INTERESTED']) outcome!: string;
  @IsOptional() @IsString() @MaxLength(1000) note?: string;
}
class FollowupDto {
  @Type(() => Date) @IsDate() dueAt!: Date;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
  @IsOptional() @IsUUID() assignedTo?: string;
}
class AssignDto {
  @IsUUID() userId!: string;
  @IsOptional() @IsString() @MaxLength(300) reason?: string;
}
class BulkDto {
  @IsIn(['assign', 'status']) action!: 'assign' | 'status';
  @IsArray() @ArrayMinSize(1) @ArrayMaxSize(200) @IsUUID('all', { each: true }) leadIds!: string[];
  @IsOptional() @IsUUID() userId?: string;
  @IsOptional() @IsEnum(LeadStatus) to?: LeadStatus;
  @IsOptional() @IsString() @MaxLength(300) reason?: string;
}
class SubmitDto {
  @IsUUID() partnerId!: string;
}
class WorkflowDto {
  @IsArray()
  @ArrayMaxSize(400)
  @ValidateNested({ each: true })
  @Type(() => TransitionDto)
  transitions!: TransitionDto[];
}
class TransitionDto {
  @IsEnum(LeadStatus) from!: LeadStatus;
  @IsEnum(LeadStatus) to!: LeadStatus;
}
class TeamDto {
  @IsString() @Length(2, 80) name!: string;
}
class MemberDto {
  @IsBoolean() active!: boolean;
  @IsOptional() @IsInt() @Min(1) @Max(1000) maxOpenLeads?: number;
}
class RuleDto {
  @IsOptional() @IsUUID() id?: string;
  @IsString() @Length(2, 100) name!: string;
  @IsInt() @Min(1) @Max(10000) priority!: number;
  @IsBoolean() active!: boolean;
  @IsObject() conditions!: RuleConditions;
  @IsUUID() teamId!: string;
}

@ApiTags('leads')
@Controller({ version: '1' })
export class LeadsPublicController {
  constructor(private readonly leads: LeadsService) {}

  /** Public enquiry. Needs consent for the current text; Idempotency-Key makes client retries safe. */
  @Public()
  @Post('leads')
  @HttpCode(202)
  @Throttle({ default: { limit, ttl: 60_000 } })
  async create(
    @Body() dto: CreateLeadDto,
    @Headers('idempotency-key') idem: string | undefined,
    @ClientInfo() ci: ClientCtx,
  ) {
    if (idem !== undefined && !/^[A-Za-z0-9_-]{8,64}$/.test(idem))
      throw new BadRequestException('Invalid Idempotency-Key');
    const r = await this.leads.create({ ...dto, idempotencyKey: idem, source: 'WEB' }, ci);
    // Deliberately uniform: duplicates are not revealed to the caller.
    return { data: { reference: r.publicId, message: 'Your enquiry has been received.' } };
  }
}

@ApiTags('leads-admin')
@ApiBearerAuth()
@Controller({ path: 'admin', version: '1' })
export class LeadsAdminController {
  constructor(
    private readonly leads: LeadsService,
    private readonly assign: AssignmentService,
    private readonly routing: PartnerRoutingService,
    private readonly prisma: PrismaService,
  ) {}

  @Get('leads')
  async list(@Query() q: ListQuery, @CurrentUser() u: AuthUser) {
    return this.leads.list(await this.leads.actor(u.id), q);
  }

  @Get('leads/:id')
  async one(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) {
    return { data: await this.leads.detail(await this.leads.actor(u.id), id) };
  }

  @Post('leads/:id/reveal-contact')
  @HttpCode(200)
  @RequirePermissions('leads:reveal_contact')
  async reveal(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.leads.revealContact(await this.leads.actor(u.id), id, ci) };
  }

  @Post('leads/:id/status')
  @HttpCode(200)
  @RequirePermissions('leads:work')
  async status(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: StatusDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return {
      data: await this.leads.staffTransition(await this.leads.actor(u.id), id, dto.to, dto, ci),
    };
  }

  @Post('leads/:id/notes')
  @RequirePermissions('leads:work')
  async note(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: NoteDto,
    @CurrentUser() u: AuthUser,
  ) {
    return { data: await this.leads.addNote(await this.leads.actor(u.id), id, dto.body) };
  }

  @Post('leads/:id/contacts')
  @RequirePermissions('leads:work')
  async contact(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: ContactDto,
    @CurrentUser() u: AuthUser,
  ) {
    return { data: await this.leads.logContact(await this.leads.actor(u.id), id, dto) };
  }

  @Post('leads/:id/followups')
  @RequirePermissions('leads:work')
  async followup(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: FollowupDto,
    @CurrentUser() u: AuthUser,
  ) {
    return { data: await this.leads.addFollowup(await this.leads.actor(u.id), id, dto) };
  }

  @Post('followups/:id/complete')
  @HttpCode(200)
  @RequirePermissions('leads:work')
  async done(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) {
    await this.leads.completeFollowup(await this.leads.actor(u.id), id);
    return { data: { ok: true } };
  }

  @Get('followups/mine')
  @RequirePermissions('leads:work')
  async mine(@Query('due') due: string | undefined, @CurrentUser() u: AuthUser) {
    return { data: await this.leads.myFollowups(await this.leads.actor(u.id), due === 'true') };
  }

  @Post('leads/:id/assign')
  @HttpCode(200)
  @RequirePermissions('leads:assign')
  async assignOne(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: AssignDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    await this.assign.manualAssign(u.id, id, dto.userId, dto.reason, 'MANUAL', ci);
    return { data: { ok: true } };
  }

  /** Per-item results; one failure does not abort the rest. Each item re-checks authorization. */
  @Post('leads/bulk')
  @HttpCode(200)
  @RequirePermissions('leads:work')
  async bulk(@Body() dto: BulkDto, @CurrentUser() u: AuthUser, @ClientInfo() ci: ClientCtx) {
    const actor = await this.leads.actor(u.id);
    if (dto.action === 'assign' && (!actor.perms.has('leads:assign') || !dto.userId))
      throw new ForbiddenException('leads:assign and userId required');
    if (dto.action === 'status' && !dto.to) throw new BadRequestException('`to` required');
    const results: { leadId: string; ok: boolean; error?: string }[] = [];
    for (const leadId of new Set(dto.leadIds)) {
      try {
        if (dto.action === 'assign') {
          await this.leads.detail(actor, leadId); // scope check
          await this.assign.manualAssign(u.id, leadId, dto.userId!, dto.reason, 'BULK', ci);
        } else await this.leads.staffTransition(actor, leadId, dto.to!, { reason: dto.reason }, ci);
        results.push({ leadId, ok: true });
      } catch (e) {
        results.push({ leadId, ok: false, error: e instanceof Error ? e.message : 'error' });
      }
    }
    return { data: results };
  }

  @Get('leads/:id/partner-options')
  @RequirePermissions('leads:work')
  async options(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) {
    await this.leads.detail(await this.leads.actor(u.id), id);
    return { data: await this.routing.evaluate(id) };
  }

  @Post('leads/:id/submit-to-partner')
  @RequirePermissions('leads:work')
  @RequireStepUp()
  async submit(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: SubmitDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    await this.leads.detail(await this.leads.actor(u.id), id);
    const s = await this.routing.submit(id, dto.partnerId, u.id, ci);
    return { data: { submissionId: s.id, status: s.status, sharedFields: s.sharedFields } };
  }

  // ── teams / routing / workflow ──
  @Get('teams')
  @RequirePermissions('teams:manage')
  async teams() {
    return {
      data: await this.prisma.team.findMany({
        include: { members: true, rules: true },
        orderBy: { name: 'asc' },
      }),
    };
  }
  @Post('teams')
  @RequirePermissions('teams:manage')
  async team(@Body() dto: TeamDto, @CurrentUser() u: AuthUser) {
    return { data: await this.assign.createTeam(dto.name, u.id) };
  }
  @Put('teams/:id/members/:userId')
  @RequirePermissions('teams:manage')
  async member(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('userId', ParseUUIDPipe) userId: string,
    @Body() dto: MemberDto,
    @CurrentUser() u: AuthUser,
  ) {
    return { data: await this.assign.setMember(id, userId, dto, u.id) };
  }
  @Post('routing-rules')
  @RequirePermissions('teams:manage')
  async rule(@Body() dto: RuleDto, @CurrentUser() u: AuthUser) {
    return { data: await this.assign.upsertRule(dto, u.id) };
  }
  @Get('routing-rules')
  @RequirePermissions('teams:manage')
  async rules() {
    return { data: await this.prisma.routingRule.findMany({ orderBy: { priority: 'asc' } }) };
  }
  @Get('lead-workflow/:vertical')
  @RequirePermissions('leads:configure')
  async wf(@Param('vertical') vertical: string) {
    if (!(vertical in Vertical)) throw new BadRequestException();
    return { data: await this.leads.getWorkflow(vertical as Vertical) };
  }
  @Put('lead-workflow/:vertical')
  @RequirePermissions('leads:configure')
  @RequireStepUp()
  async setWf(
    @Param('vertical') vertical: string,
    @Body() dto: WorkflowDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    if (!(vertical in Vertical)) throw new BadRequestException();
    await this.leads.setWorkflow(vertical as Vertical, dto.transitions, u.id, ci);
    return { data: { ok: true } };
  }
}
