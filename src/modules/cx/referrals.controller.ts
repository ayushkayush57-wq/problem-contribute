import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Matches } from 'class-validator';
import { CurrentUser, UserTypes } from '../../common/decorators/auth.decorators';
import { AuthUser } from '../../common/types/auth-user';
import { cxLimit } from './limits';
import { ReferralsService } from './referrals.service';

class ApplyDto {
  @Matches(/^[A-Za-z0-9]{9}$/) code!: string;
}

@ApiTags('referrals')
@ApiBearerAuth()
@UserTypes('CUSTOMER')
@Controller({ path: 'me/referral', version: '1' })
export class ReferralsController {
  constructor(private readonly svc: ReferralsService) {}

  @Get()
  async mine(@CurrentUser() u: AuthUser) {
    return { data: await this.svc.mine(u.id) };
  }

  @Post('apply')
  @HttpCode(200)
  @Throttle({ default: { limit: cxLimit(5), ttl: 60_000 } })
  async apply(@Body() dto: ApplyDto, @CurrentUser() u: AuthUser) {
    await this.svc.apply(u.id, dto.code);
    return { data: { ok: true } };
  }
}
