import {
  BadRequestException,
  Body,
  Controller,
  Delete,
  Get,
  Header,
  HttpCode,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  Res,
  UploadedFile,
  UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsEnum,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import type { Response } from 'express';
import { memoryStorage } from 'multer';
import {
  ClientCtx,
  ClientInfo,
  CurrentUser,
  Public,
  RequirePermissions,
  UserTypes,
} from '../../common/decorators/auth.decorators';
import { AuthUser } from '../../common/types/auth-user';
import { ApplicationStatus } from '../../generated/prisma/client';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { AccessControlService } from '../access-control/access-control.service';
import { SignedUrlService } from '../../common/files/signed-url.service';
import { ApplicationsService } from './applications.service';

class ListQuery {
  @IsOptional() @IsEnum(ApplicationStatus) status?: ApplicationStatus;
  @IsOptional() @IsString() @MaxLength(60) q?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}
class StatusDto {
  @IsEnum(ApplicationStatus) to!: ApplicationStatus;
  @IsOptional() @IsString() @MaxLength(500) evidence?: string;
  @IsOptional() @IsString() @Length(3, 300) rejectionReason?: string;
}
class InfoDto {
  @IsString() @Length(5, 1000) message!: string;
}
class ReviewDto {
  @IsIn(['VERIFIED', 'REJECTED']) verdict!: 'VERIFIED' | 'REJECTED';
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}

@ApiTags('applications-admin')
@ApiBearerAuth()
@Controller({ path: 'admin/applications', version: '1' })
export class ApplicationsAdminController {
  constructor(
    private readonly apps: ApplicationsService,
    private readonly prisma: PrismaService,
    private readonly ac: AccessControlService,
  ) {}

  /** Agents see only applications of leads assigned to them. */
  private async scope(userId: string) {
    const perms = await this.ac.permissionsOf(userId);
    return {
      perms,
      where: perms.has('leads:view_all') ? {} : { lead: { assignedUserId: userId } },
    };
  }

  @Get()
  @RequirePermissions('applications:view')
  async list(@Query() q: ListQuery, @CurrentUser() u: AuthUser) {
    const { where: sc } = await this.scope(u.id);
    const page = q.page ?? 1;
    const pageSize = q.pageSize ?? 25;
    const where = { ...sc, status: q.status, ...(q.q ? { reference: q.q } : {}) };
    const [data, total] = await Promise.all([
      this.prisma.application.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * pageSize,
        take: pageSize,
        select: {
          id: true,
          publicId: true,
          reference: true,
          status: true,
          createdAt: true,
          productId: true,
          partnerId: true,
          leadId: true,
        },
      }),
      this.prisma.application.count({ where }),
    ]);
    return { data, meta: { page, pageSize, total } };
  }

  @Get(':id')
  @RequirePermissions('applications:view')
  async one(@Param('id', ParseUUIDPipe) id: string, @CurrentUser() u: AuthUser) {
    const { where } = await this.scope(u.id);
    const a = await this.prisma.application.findFirst({
      where: { id, ...where },
      include: {
        events: { orderBy: { id: 'asc' } },
        documents: {
          select: {
            id: true,
            docType: true,
            status: true,
            filename: true,
            mime: true,
            sizeBytes: true,
            reviewNote: true,
          },
        },
        infoRequests: true,
      },
    });
    if (!a) throw new NotFoundException();
    return { data: { ...a, events: a.events.map((e) => ({ ...e, id: e.id.toString() })) } };
  }

  @Post(':id/status')
  @HttpCode(200)
  @RequirePermissions('applications:manage')
  async status(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: StatusDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    const { perms, where } = await this.scope(u.id);
    if (
      !(await this.prisma.application.findFirst({ where: { id, ...where }, select: { id: true } }))
    )
      throw new NotFoundException();
    const override = !!dto.evidence;
    await this.apps.setStatus(
      id,
      dto.to,
      {
        provenance: override ? 'ADMIN_EVIDENCE' : 'STAFF',
        actorId: u.id,
        evidence: dto.evidence,
        rejectionReason: dto.rejectionReason,
        canOverride: perms.has('leads:override_partner_status'),
      },
      ci,
    );
    return { data: { ok: true } };
  }

  @Post(':id/info-requests')
  @RequirePermissions('applications:manage')
  async info(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: InfoDto,
    @CurrentUser() u: AuthUser,
  ) {
    const { where } = await this.scope(u.id);
    if (
      !(await this.prisma.application.findFirst({ where: { id, ...where }, select: { id: true } }))
    )
      throw new NotFoundException();
    return { data: await this.apps.requestInfo(id, dto.message, u.id) };
  }

  @Post(':id/documents/:docId/review')
  @HttpCode(200)
  @RequirePermissions('applications:manage')
  async review(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('docId', ParseUUIDPipe) docId: string,
    @Body() dto: ReviewDto,
    @CurrentUser() u: AuthUser,
  ) {
    const { where } = await this.scope(u.id);
    if (
      !(await this.prisma.application.findFirst({ where: { id, ...where }, select: { id: true } }))
    )
      throw new NotFoundException();
    await this.apps.reviewDocument(id, docId, dto.verdict, dto.note, u.id);
    return { data: { ok: true } };
  }

  @Get(':id/documents/:docId/download-url')
  @RequirePermissions('applications:documents')
  async download(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('docId', ParseUUIDPipe) docId: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    const { where } = await this.scope(u.id);
    if (
      !(await this.prisma.application.findFirst({ where: { id, ...where }, select: { id: true } }))
    )
      throw new NotFoundException();
    return { data: await this.apps.downloadUrl(id, docId, u.id, ci) };
  }
}

@ApiTags('applications-customer')
@ApiBearerAuth()
@UserTypes('CUSTOMER')
@Controller({ path: 'me/applications', version: '1' })
export class ApplicationsCustomerController {
  constructor(
    private readonly apps: ApplicationsService,
    private readonly prisma: PrismaService,
  ) {}

  private async mine(userId: string, id: string) {
    const c = await this.prisma.customer.findUnique({ where: { userId } });
    const a = c
      ? await this.prisma.application.findFirst({ where: { publicId: id, customerId: c.id } })
      : null;
    if (!c || !a) throw new NotFoundException();
    return { customerId: c.id, app: a };
  }

  @Post(':id/documents/:docType')
  @HttpCode(201)
  @UseInterceptors(
    FileInterceptor('file', {
      storage: memoryStorage(),
      limits: { fileSize: 5 * 1024 * 1024, files: 1 },
    }),
  )
  async upload(
    @Param('id') id: string,
    @Param('docType') docType: string,
    @UploadedFile() file: Express.Multer.File | undefined,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    if (!file) throw new BadRequestException('file is required');
    const { customerId, app } = await this.mine(u.id, id);
    return { data: await this.apps.uploadDocument(customerId, app.id, docType, file, u.id, ci) };
  }

  /** The customer's own documents with what they may do (download / delete). 404 unless the application is theirs. */
  @Get(':id/documents')
  async documents(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    const { customerId, app } = await this.mine(u.id, id);
    return { data: await this.apps.listCustomerDocuments(customerId, app.id) };
  }

  /** Short-lived signed link (same mechanism as staff downloads); issuing one is audited. */
  @Get(':id/documents/:docId/download-url')
  async downloadUrl(
    @Param('id') id: string,
    @Param('docId', ParseUUIDPipe) docId: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    const { customerId, app } = await this.mine(u.id, id);
    return { data: await this.apps.customerDownloadUrl(customerId, app.id, docId, u.id, ci) };
  }

  @Delete(':id/documents/:docId')
  async deleteDocument(
    @Param('id') id: string,
    @Param('docId', ParseUUIDPipe) docId: string,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    const { customerId, app } = await this.mine(u.id, id);
    return { data: await this.apps.deleteCustomerDocument(customerId, app.id, docId, u.id, ci) };
  }

  @Post(':id/info-requests/:requestId/fulfil')
  @HttpCode(200)
  async fulfil(
    @Param('id') id: string,
    @Param('requestId', ParseUUIDPipe) requestId: string,
    @CurrentUser() u: AuthUser,
  ) {
    const { customerId, app } = await this.mine(u.id, id);
    await this.apps.fulfilInfo(customerId, app.id, requestId);
    return { data: { ok: true } };
  }

  @Post(':id/cancel')
  @HttpCode(200)
  async cancel(@Param('id') id: string, @CurrentUser() u: AuthUser, @ClientInfo() ci: ClientCtx) {
    const { app } = await this.mine(u.id, id);
    await this.apps.setStatus(app.id, 'CANCELLED', { provenance: 'CUSTOMER', actorId: u.id }, ci);
    return { data: { ok: true } };
  }
}

@ApiTags('files')
@Controller({ path: 'files', version: '1' })
export class FilesController {
  constructor(private readonly signer: SignedUrlService) {}

  /** The signed, expiring token is the authorisation. Never cached, never sniffed, always a download. */
  @Public()
  @Get(':token')
  @Header('Cache-Control', 'private, no-store')
  @Header('X-Content-Type-Options', 'nosniff')
  async file(@Param('token') token: string, @Res() res: Response) {
    const f = await this.signer.read(token);
    res.setHeader('Content-Type', f.mime);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${f.filename.replace(/[^\w.\- ]/g, '_')}"`,
    );
    res.send(f.data);
  }
}
