import { Controller, Get, HttpCode, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import {
  CurrentUser,
  RequirePermissions,
  RequireStepUp,
} from '../../common/decorators/auth.decorators';
import { AuthUser } from '../../common/types/auth-user';
import { RetentionService } from './retention.service';

@ApiTags('retention')
@ApiBearerAuth()
@Controller({ path: 'admin/retention', version: '1' })
export class RetentionController {
  constructor(private readonly svc: RetentionService) {}

  @Get('preview')
  @RequirePermissions('retention:view')
  async preview() {
    return { data: await this.svc.preview() };
  }

  /** Runs inline (bounded batches). The same code runs daily from the worker. */
  @Post('run')
  @HttpCode(200)
  @RequirePermissions('retention:run')
  @RequireStepUp()
  async run(@CurrentUser() u: AuthUser) {
    return { data: await this.svc.run(u.id) };
  }
}
