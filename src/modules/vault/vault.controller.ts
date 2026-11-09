import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
  Query,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsISO8601,
  IsObject,
  IsOptional,
  IsString,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
} from 'class-validator';
import { memoryStorage } from 'multer';
import {
  ClientCtx,
  ClientInfo,
  CurrentUser,
  RequirePermissions,
  UserTypes,
} from '../../common/decorators/auth.decorators';
import { AuthUser } from '../../common/types/auth-user';
import { NoStoreInterceptor } from '../../common/utils/no-store.interceptor';
import { VaultService } from './vault.service';
import { VAULT_KINDS, VAULT_MAX_BYTES, VaultKind } from './vault.validators';

const perMinute = (): number => Number(process.env.THROTTLE_LOGIN_PER_MINUTE ?? 10);

const toBool = ({ value }: { value: unknown }) =>
  value === true || value === 'true' ? true : value === false || value === 'false' ? false : value;

class UploadDto {
  @IsIn(VAULT_KINDS as unknown as string[]) kind!: VaultKind;
  @IsOptional() @IsString() @MaxLength(80) label?: string;
  @IsOptional() @IsISO8601() issuedAt?: string;
  @IsOptional() @IsISO8601() expiresAt?: string;
  @IsOptional() @Transform(toBool) @IsBoolean() attestMasked?: boolean;
}
class UpdateDto {
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsString() @MaxLength(80) label?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsISO8601() issuedAt?: string | null;
  @IsOptional() @ValidateIf((_, v) => v !== null) @IsISO8601() expiresAt?: string | null;
}
class ConsentDto {
  @IsBoolean() granted!: boolean;
  @IsInt() @Min(1) version!: number;
}
class ReviewDto {
  @IsIn(['CONFIRM', 'CORRECT', 'REJECT']) action!: 'CONFIRM' | 'CORRECT' | 'REJECT';
  @IsOptional() @IsObject() fields?: Record<string, string>;
}
class ShareDto {
  @Matches(/^vdoc_[a-z0-9]{12}$/, { message: 'documentId is not valid' }) documentId!: string;
  @IsBoolean() consent!: boolean;
  @IsInt() @Min(1) consentVersion!: number;
}
class AdminListQuery {
  @IsOptional() @IsIn(['PENDING_SCAN', 'ACTIVE', 'INFECTED', 'EXPIRED', 'DELETED']) status?: string;
  @IsOptional() @IsIn(VAULT_KINDS as unknown as string[]) kind?: string;
  @IsOptional() @IsString() @Length(3, 40) customer?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}

@ApiTags('vault')
@ApiBearerAuth()
@UserTypes('CUSTOMER')
@Controller({ path: 'me/vault', version: '1' })
@UseInterceptors(NoStoreInterceptor)
export class VaultController {
  constructor(private readonly svc: VaultService) {}

  @Get('consents')
  async consents(@CurrentUser() u: AuthUser) {
    return { data: await this.svc.consents(u.id) };
  }

  @Post('consents')
  @HttpCode(200)
  async setConsent(
    @Body() dto: ConsentDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.svc.setExtractConsent(u.id, dto.granted, dto.version, ci) };
  }

  @Get('documents')
  async list(@CurrentUser() u: AuthUser) {
    return { data: await this.svc.list(u.id) };
  }

  @Post('documents')
  @HttpCode(201)
  @Throttle({ default: { limit: perMinute, ttl: 60_000 } })
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: VAULT_MAX_BYTES, files: 1 },
    }),
  )
  async upload(
    @UploadedFile() file: Express.Multer.File | undefined,
    @Body() dto: UploadDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    if (!file) throw new BadRequestException('file is required');
    return { data: await this.svc.upload(u.id, file, dto, ci) };
  }

  @Get('documents/:id')
  async one(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return { data: await this.svc.one(u.id, id) };
  }

  @Patch('documents/:id')
  async update(
    @Param('id') id: string,
    @Body() dto: UpdateDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.svc.update(u.id, id, dto, ci) };
  }

  @Delete('documents/:id')
  @HttpCode(200)
  async remove(@Param('id') id: string, @CurrentUser() u: AuthUser, @ClientInfo() ci: ClientCtx) {
    await this.svc.remove(u.id, id, ci);
    return { data: { ok: true } };
  }

  @Get('documents/:id/download-url')
  async download(@Param('id') id: string, @CurrentUser() u: AuthUser, @ClientInfo() ci: ClientCtx) {
    return { data: await this.svc.downloadUrl(u.id, id, ci) };
  }

  @Post('documents/:id/extract')
  @HttpCode(201)
  @Throttle({ default: { limit: perMinute, ttl: 60_000 } })
  async extract(@Param('id') id: string, @CurrentUser() u: AuthUser, @ClientInfo() ci: ClientCtx) {
    return { data: await this.svc.extract(u.id, id, ci) };
  }

  @Get('documents/:id/extractions')
  async extractions(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return { data: await this.svc.extractions(u.id, id) };
  }

  @Post('extractions/:eid/review')
  @HttpCode(200)
  async review(
    @Param('eid', ParseUUIDPipe) eid: string,
    @Body() dto: ReviewDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.svc.review(u.id, eid, dto, ci) };
  }

  @Post('extractions/:eid/prefill')
  @HttpCode(200)
  async prefill(
    @Param('eid', ParseUUIDPipe) eid: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.svc.prefill(u.id, eid, ci) };
  }
}

/** Reuse a vault document in one of the caller's applications (:id is the application publicId; not yours => 404). */
@ApiTags('vault')
@ApiBearerAuth()
@UserTypes('CUSTOMER')
@Controller({ path: 'me/applications/:id/vault-shares', version: '1' })
@UseInterceptors(NoStoreInterceptor)
export class VaultShareController {
  constructor(private readonly svc: VaultService) {}

  @Get('consent')
  async consent() {
    return { data: await this.svc.shareConsent() };
  }

  @Get()
  async list(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return { data: await this.svc.listShares(u.id, id) };
  }

  @Post()
  @HttpCode(201)
  @Throttle({ default: { limit: perMinute, ttl: 60_000 } })
  async share(
    @Param('id') id: string,
    @Body() dto: ShareDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.svc.share(u.id, id, dto, ci) };
  }

  @Delete(':shareId')
  @HttpCode(200)
  async revoke(
    @Param('id') id: string,
    @Param('shareId', ParseUUIDPipe) shareId: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    await this.svc.revokeShare(u.id, id, shareId, ci);
    return { data: { ok: true } };
  }
}

/** Staff: metadata only. File contents are never exposed here; shared application documents download through the existing audited document route. */
@ApiTags('vault-admin')
@ApiBearerAuth()
@Controller({ path: 'admin', version: '1' })
@UseInterceptors(NoStoreInterceptor)
export class VaultAdminController {
  constructor(private readonly svc: VaultService) {}

  @Get('vault/documents')
  @RequirePermissions('vault:view_meta')
  async list(@Query() q: AdminListQuery, @CurrentUser() u: AuthUser, @ClientInfo() ci: ClientCtx) {
    return this.svc.adminList({ ...q, page: q.page ?? 1, pageSize: q.pageSize ?? 25 }, u.id, ci);
  }

  @Get('applications/:id/vault-shares')
  @RequirePermissions('vault:view_meta')
  async shares(
    @Param('id', ParseUUIDPipe) id: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.svc.adminApplicationShares(id, u.id, ci) };
  }
}
