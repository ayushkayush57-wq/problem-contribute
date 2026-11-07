import { Body, Controller, HttpCode, Post, Req, Res, UnauthorizedException } from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { IsEmail, IsString, Length, Matches, MaxLength } from 'class-validator';
import type { Request, Response } from 'express';
import {
  ClientCtx,
  ClientInfo,
  CurrentUser,
  Public,
} from '../../common/decorators/auth.decorators';
import { AuthUser } from '../../common/types/auth-user';
import { Inject } from '@nestjs/common';
import { APP_ENV } from '../../config/config.module';
import { Env } from '../../config/env';
import { AccountRecoveryService } from './account-recovery.service';
import { AuthService, Issued } from './auth.service';

/** Read lazily so deployments (and tests) can tune it via THROTTLE_LOGIN_PER_MINUTE. */
const authLimit = (): number => Number(process.env.THROTTLE_LOGIN_PER_MINUTE ?? 10);
const COOKIE = 'refresh_token';
const COOKIE_PATH = '/api/v1/auth';

class LoginDto {
  @IsEmail() @MaxLength(254) email!: string;
  @IsString() @Length(1, 200) password!: string;
}
class MfaTokenDto {
  @IsString() @MaxLength(2000) mfaToken!: string;
}
class MfaVerifyDto extends MfaTokenDto {
  @Matches(/^\d{6}$/) code!: string;
}
class ChangePasswordDto {
  @IsString() @Length(1, 200) currentPassword!: string;
  @IsString()
  @Length(12, 128)
  @Matches(/(?=.*[a-z])(?=.*[A-Z])(?=.*\d)/, { message: 'Password needs upper, lower and a digit' })
  newPassword!: string;
}
class ResetRequestDto {
  @IsEmail() @MaxLength(254) email!: string;
}
class ResetConfirmDto {
  @IsString() @Length(20, 200) token!: string;
  @IsString()
  @Length(12, 128)
  @Matches(/(?=.*[a-z])(?=.*[A-Z])(?=.*\d)/, { message: 'Password needs upper, lower and a digit' })
  newPassword!: string;
}
class StepUpDto {
  @Matches(/^\d{6}$/) code!: string;
}

@ApiTags('auth')
@Controller({ path: 'auth', version: '1' })
export class AuthController {
  constructor(
    private readonly auth: AuthService,
    private readonly recovery: AccountRecoveryService,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  private setCookie(res: Response, i: Issued): { accessToken: string; expiresIn: number } {
    res.cookie(COOKIE, i.refreshToken, {
      httpOnly: true,
      secure: this.env.NODE_ENV === 'production',
      sameSite: 'strict',
      path: COOKIE_PATH,
      expires: i.refreshExpiresAt,
    });
    return { accessToken: i.accessToken, expiresIn: i.expiresIn };
  }

  @Public()
  @Post('login')
  @HttpCode(200)
  @Throttle({ default: { limit: authLimit, ttl: 60_000 } })
  async login(
    @Body() dto: LoginDto,
    @ClientInfo() ci: ClientCtx,
    @Res({ passthrough: true }) res: Response,
  ) {
    const r = await this.auth.login(dto.email, dto.password, ci);
    // Only reachable with DEV_STAFF_PASSWORD_ONLY (never in production): tokens straight away, same shape as mfa/verify.
    return 'issued' in r ? this.setCookie(res, r.issued) : r;
  }

  @Public()
  @Post('mfa/enroll')
  @HttpCode(200)
  @Throttle({ default: { limit: authLimit, ttl: 60_000 } })
  enroll(@Body() dto: MfaTokenDto) {
    return this.auth.enrollMfa(dto.mfaToken);
  }

  @Public()
  @Post('mfa/verify')
  @HttpCode(200)
  @Throttle({ default: { limit: authLimit, ttl: 60_000 } })
  async verify(
    @Body() dto: MfaVerifyDto,
    @ClientInfo() ci: ClientCtx,
    @Res({ passthrough: true }) res: Response,
  ) {
    return this.setCookie(res, await this.auth.verifyMfa(dto.mfaToken, dto.code, ci));
  }

  /** Cookie is SameSite=Strict and path-scoped; the body carries no token, so CSRF cannot read the result. */
  @Public()
  @Post('refresh')
  @HttpCode(200)
  @Throttle({ default: { limit: authLimit, ttl: 60_000 } })
  async refresh(
    @Req() req: Request,
    @ClientInfo() ci: ClientCtx,
    @Res({ passthrough: true }) res: Response,
  ) {
    const token = (req.cookies as Record<string, string | undefined> | undefined)?.[COOKIE];
    if (!token) throw new UnauthorizedException();
    return this.setCookie(res, await this.auth.refresh(token, ci));
  }

  @ApiBearerAuth()
  @Post('step-up')
  @HttpCode(200)
  @Throttle({ default: { limit: authLimit, ttl: 60_000 } })
  stepUp(@Body() dto: StepUpDto, @CurrentUser() u: AuthUser, @ClientInfo() ci: ClientCtx) {
    return this.auth.stepUp(u.id, u.sessionId, dto.code, ci);
  }

  /** Same 202 whether or not the address belongs to an account. */
  @Public()
  @Post('password-reset/request')
  @HttpCode(202)
  @Throttle({ default: { limit: authLimit, ttl: 60_000 } })
  async resetRequest(@Body() dto: ResetRequestDto, @ClientInfo() ci: ClientCtx) {
    await this.recovery.request(dto.email, ci);
    return {
      data: { message: 'If an account exists for that address, a reset link has been sent.' },
    };
  }

  @Public()
  @Post('password-reset/confirm')
  @HttpCode(204)
  @Throttle({ default: { limit: authLimit, ttl: 60_000 } })
  async resetConfirm(@Body() dto: ResetConfirmDto, @ClientInfo() ci: ClientCtx) {
    await this.recovery.confirm(dto.token, dto.newPassword, ci);
  }

  @ApiBearerAuth()
  @Post('change-password')
  @HttpCode(204)
  @Throttle({ default: { limit: authLimit, ttl: 60_000 } })
  changePassword(
    @Body() dto: ChangePasswordDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return this.auth.changePassword(u.id, u.sessionId, dto.currentPassword, dto.newPassword, ci);
  }

  @ApiBearerAuth()
  @Post('logout')
  @HttpCode(204)
  async logout(
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.auth.logout(u.sessionId, u.id, ci);
    res.clearCookie(COOKIE, { path: COOKIE_PATH });
  }

  @ApiBearerAuth()
  @Post('logout-all')
  @HttpCode(204)
  async logoutAll(
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
    @Res({ passthrough: true }) res: Response,
  ) {
    await this.auth.logoutAll(u.id, ci);
    res.clearCookie(COOKIE, { path: COOKIE_PATH });
  }
}
