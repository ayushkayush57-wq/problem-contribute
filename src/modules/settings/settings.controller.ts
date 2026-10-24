import { Body, Controller, Get, HttpStatus, Param, Put, Res } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { IsDefined } from 'class-validator';
import type { Response } from 'express';
import {
  ClientCtx,
  ClientInfo,
  CurrentUser,
  RequirePermissions,
  RequireStepUp,
} from '../../common/decorators/auth.decorators';
import { AuthUser } from '../../common/types/auth-user';
import { SettingsService } from './settings.service';

class SetSettingDto {
  @IsDefined() value!: unknown;
}

@ApiTags('settings')
@ApiBearerAuth()
@Controller({ path: 'admin/settings', version: '1' })
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  @Get()
  @RequirePermissions('settings:view')
  async list() {
    return { data: await this.settings.list() };
  }

  /** 200 when applied; 202 + approvalId when the key needs a second person to approve. */
  @Put(':key')
  @RequirePermissions('settings:manage')
  @RequireStepUp()
  async set(
    @Param('key') key: string,
    @Body() dto: SetSettingDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.settings.change(key, dto.value, u.id, ci);
    if (!r.applied) res.status(HttpStatus.ACCEPTED);
    return { data: r };
  }
}
