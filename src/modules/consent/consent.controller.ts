import { Body, Controller, Get, Param, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsString, Length, Matches } from 'class-validator';
import {
  ClientCtx,
  ClientInfo,
  CurrentUser,
  Public,
  RequirePermissions,
  RequireStepUp,
} from '../../common/decorators/auth.decorators';
import { AuthUser } from '../../common/types/auth-user';
import { AuditService } from '../audit/audit.service';
import { ConsentService } from './consent.service';

class PublishConsentDto {
  @Matches(/^[A-Z][A-Z0-9_]{2,60}$/) purpose!: string;
  @IsString() @Length(20, 20000) text!: string;
}

@ApiTags('consent')
@Controller({ version: '1' })
export class ConsentController {
  constructor(
    private readonly consent: ConsentService,
    private readonly audit: AuditService,
  ) {}

  /** Public: the text a customer sees must be retrievable by anyone. */
  @Public()
  @Get('consent/:purpose/current')
  async current(@Param('purpose') purpose: string) {
    const v = await this.consent.currentVersion(purpose);
    return {
      data: v
        ? { purpose: v.purpose, version: v.version, text: v.text, effectiveAt: v.effectiveAt }
        : null,
    };
  }

  @ApiBearerAuth()
  @Post('admin/consent-versions')
  @RequirePermissions('consent:manage')
  @RequireStepUp()
  async publish(
    @Body() dto: PublishConsentDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    const v = await this.consent.publishVersion(dto.purpose, dto.text, new Date());
    await this.audit.record({
      actorId: u.id,
      action: 'consent.version_published',
      entityType: 'consent_version',
      entityId: v.id,
      metadata: { purpose: v.purpose, version: v.version },
      ...ci,
    });
    return { data: { id: v.id, purpose: v.purpose, version: v.version } };
  }
}
