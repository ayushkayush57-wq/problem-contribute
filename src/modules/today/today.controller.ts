import { Controller, Get } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { CurrentUser, UserTypes } from '../../common/decorators/auth.decorators';
import { AuthUser } from '../../common/types/auth-user';
import { TodayService } from './today.service';

@ApiTags('today')
@ApiBearerAuth()
@UserTypes('STAFF')
@Controller({ path: 'admin/today', version: '1' })
export class TodayController {
  constructor(private readonly svc: TodayService) {}

  /** No permission annotation on purpose: every staff member may call it; each counter is filtered by its own permission. */
  @Get()
  async today(@CurrentUser() u: AuthUser) {
    const counters = await this.svc.forUser(u.id);
    return { data: { counters, total: counters.reduce((a, c) => a + c.count, 0) } };
  }
}
