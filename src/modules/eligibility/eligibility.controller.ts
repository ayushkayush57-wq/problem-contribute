import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Headers,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Query,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsBoolean,
  IsEnum,
  IsIn,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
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
  UserTypes,
} from '../../common/decorators/auth.decorators';
import { AuthUser } from '../../common/types/auth-user';
import { DraftStage, RuleStatus } from '../../generated/prisma/client';
import { DraftsService } from './drafts.service';
import { EligibilityService } from './eligibility.service';
import { RulesService } from './rules.service';

const limit = (): number => Number(process.env.THROTTLE_ELIGIBILITY_PER_MINUTE ?? 30);
const readLimit = (): number => Number(process.env.THROTTLE_ELIGIBILITY_READ_PER_MINUTE ?? 120);

class ConsentItem {
  @Matches(/^[A-Z][A-Z0-9_]{2,60}$/) purpose!: string;
  @IsInt() @Min(1) version!: number;
  @IsBoolean() granted!: boolean;
}
class EvaluateDto {
  /** Applicant details; validated by the engine's strict profile schema (docs/e4-eligibility.md). */
  @IsObject() profile!: Record<string, unknown>;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(4)
  @ValidateNested({ each: true })
  @Type(() => ConsentItem)
  consents!: ConsentItem[];
}
class ClaimDto {
  @IsString() @MaxLength(200) token!: string;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(4)
  @ValidateNested({ each: true })
  @Type(() => ConsentItem)
  consents!: ConsentItem[];
}
class StartDto {
  @Matches(/^elg_[a-z0-9]{14}$/) eligibilityId!: string;
  @Matches(/^[a-z0-9]+(?:-[a-z0-9]+)*$/) productSlug!: string;
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(6)
  @ValidateNested({ each: true })
  @Type(() => ConsentItem)
  consents!: ConsentItem[];
  @IsOptional() @Matches(/^[A-Za-z0-9_-]{6,64}$/) clickId?: string;
  @IsOptional() @Matches(/^\/[A-Za-z0-9\-._~/%]{0,200}$/) landingPage?: string;
}
class DraftPatchDto {
  @IsOptional() @IsEnum(DraftStage) stage?: DraftStage;
  @IsOptional() @IsObject() data?: Record<string, unknown>;
}
class ResumeDto {
  @IsString() @MaxLength(100) token!: string;
}

@ApiTags('eligibility')
@Controller({ path: 'eligibility', version: '1' })
export class EligibilityPublicController {
  constructor(private readonly svc: EligibilityService) {}

  /**
   * Public, rate limited. No login or OTP needed to compute; the response carries an access token for this result only.
   * Requires consent to process the details (ELIGIBILITY_PROCESSING, current text version).
   */
  @Public()
  @Post()
  @Throttle({ default: { limit, ttl: 60_000 } })
  async evaluate(@Body() dto: EvaluateDto, @ClientInfo() ci: ClientCtx) {
    return { data: await this.svc.evaluate(dto.profile, dto.consents, ci) };
  }

  /** The access token (header X-Eligibility-Token) is the credential; a wrong token and an unknown id are both 404. */
  @Public()
  @Get(':publicId')
  @Throttle({ default: { limit: readLimit, ttl: 60_000 } })
  async one(
    @Param('publicId') id: string,
    @Headers('x-eligibility-token') token: string | undefined,
  ) {
    return { data: await this.svc.getWithToken(id, token) };
  }
}

@ApiTags('eligibility-customer')
@ApiBearerAuth()
@UserTypes('CUSTOMER')
@Controller({ version: '1' })
export class EligibilityCustomerController {
  constructor(
    private readonly svc: EligibilityService,
    private readonly drafts: DraftsService,
  ) {}

  @Get('me/eligibility')
  async list(@CurrentUser() u: AuthUser) {
    return { data: await this.svc.listMine(u.id) };
  }

  @Get('me/eligibility/:publicId')
  async one(@Param('publicId') id: string, @CurrentUser() u: AuthUser) {
    return { data: await this.svc.getMine(u.id, id) };
  }

  /** Saves an anonymous result to the signed-in customer. Needs the access token and a fresh processing consent. */
  @Post('me/eligibility/:publicId/claim')
  @HttpCode(200)
  async claim(
    @Param('publicId') id: string,
    @Body() dto: ClaimDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.svc.claim(u.id, id, dto.token, dto.consents, ci) };
  }

  /** Turns a chosen offer into a Lead for that product and a resumable draft. Shares details with the lender (consent). */
  @Post('me/applications/start')
  @HttpCode(201)
  @Throttle({ default: { limit, ttl: 60_000 } })
  async start(@Body() dto: StartDto, @CurrentUser() u: AuthUser, @ClientInfo() ci: ClientCtx) {
    return { data: await this.drafts.start(u.id, dto, ci) };
  }

  @Get('me/application-drafts')
  async drafts_(@CurrentUser() u: AuthUser) {
    return { data: await this.drafts.list(u.id) };
  }

  @Post('me/application-drafts/resume')
  @HttpCode(200)
  async resume(@Body() dto: ResumeDto, @CurrentUser() u: AuthUser) {
    return { data: await this.drafts.resume(u.id, dto.token) };
  }

  @Get('me/application-drafts/:id')
  async draft(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return { data: await this.drafts.get(u.id, id) };
  }

  @Patch('me/application-drafts/:id')
  async patch(@Param('id') id: string, @Body() dto: DraftPatchDto, @CurrentUser() u: AuthUser) {
    return { data: await this.drafts.update(u.id, id, dto) };
  }
}

// ───────── admin ─────────
class RuleListQuery {
  @IsOptional() @IsUUID() productId?: string;
  @IsOptional() @IsEnum(RuleStatus) status?: RuleStatus;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}
class CreateRuleDto {
  @IsOptional() @IsObject() rule?: Record<string, unknown>;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
  /** copy the rule document of this version into the new draft */
  @IsOptional() @IsUUID() cloneFromId?: string;
}
class UpdateRuleDto {
  @IsObject() rule!: Record<string, unknown>;
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}
class SandboxDto {
  @IsObject() rule!: Record<string, unknown>;
  @IsOptional() @IsUUID() productId?: string;
  @IsObject() profile!: Record<string, unknown>;
}
class ReplayQuery {
  @IsOptional() @IsIn(['snapshot', 'current']) mode?: 'snapshot' | 'current';
}
class DiffQuery {
  @IsUUID() against!: string;
}

@ApiTags('eligibility-admin')
@ApiBearerAuth()
@Controller({ path: 'admin/eligibility', version: '1' })
export class EligibilityAdminController {
  constructor(
    private readonly rules: RulesService,
    private readonly svc: EligibilityService,
  ) {}

  /** JSON Schema of the rule format, for the editor and for documentation. */
  @Get('rule-schema')
  @RequirePermissions('eligibility:rules_view')
  schema() {
    return { data: this.rules.schema() };
  }

  @Get('rules')
  @RequirePermissions('eligibility:rules_view')
  list(@Query() q: RuleListQuery) {
    return this.rules.list(q);
  }

  @Get('rules/:id')
  @RequirePermissions('eligibility:rules_view')
  async one(@Param('id', ParseUUIDPipe) id: string) {
    return { data: await this.rules.get(id) };
  }

  @Get('rules/:id/diff')
  @RequirePermissions('eligibility:rules_view')
  async diff(@Param('id', ParseUUIDPipe) id: string, @Query() q: DiffQuery) {
    return { data: await this.rules.diff(id, q.against) };
  }

  @Post('products/:productId/rules')
  @HttpCode(201)
  @RequirePermissions('eligibility:rules_manage')
  async create(
    @Param('productId', ParseUUIDPipe) productId: string,
    @Body() dto: CreateRuleDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    if (!dto.rule && !dto.cloneFromId)
      throw new BadRequestException('rule or cloneFromId is required');
    return {
      data: await this.rules.create(productId, dto.rule, dto.note, u.id, ci, dto.cloneFromId),
    };
  }

  @Put('rules/:id')
  @RequirePermissions('eligibility:rules_manage')
  async update(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateRuleDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.rules.update(id, dto.rule, dto.note, u.id, ci) };
  }

  @Delete('rules/:id')
  @RequirePermissions('eligibility:rules_manage')
  async remove(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    await this.rules.remove(id, u.id, ci);
    return { data: { ok: true } };
  }

  /** Opens an activation approval; a different person with eligibility:rules_approve decides it in /admin/approvals. */
  @Post('rules/:id/submit')
  @HttpCode(200)
  @RequirePermissions('eligibility:rules_manage')
  async submit(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.rules.submit(id, u.id, ci) };
  }

  @Post('rules/:id/retire')
  @HttpCode(200)
  @RequirePermissions('eligibility:rules_manage')
  async retire(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.rules.requestRetire(id, u.id, ci) };
  }

  /** Evaluate a profile against a rule document (and optionally a product's pricing) without saving anything. */
  @Post('sandbox')
  @HttpCode(200)
  @RequirePermissions('eligibility:rules_view')
  async sandbox(@Body() dto: SandboxDto) {
    return { data: await this.svc.sandbox(dto) };
  }

  /** Audit replay of a stored decision. Reads (decrypts) applicant data internally; the response contains none. */
  @Post('replay/:publicId')
  @HttpCode(200)
  @RequirePermissions('eligibility:rules_view')
  async replay(
    @Param('publicId') id: string,
    @Query() q: ReplayQuery,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.svc.replay(id, q.mode ?? 'snapshot', u.id, ci) };
  }
}
