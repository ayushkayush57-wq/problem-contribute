import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request } from 'express';
import { APP_ENV } from '../../config/config.module';
import { Env } from '../../config/env';
import { AccessControlService } from '../../modules/access-control/access-control.service';
import { IS_PUBLIC, PERMISSIONS, STEP_UP, USER_TYPES } from '../decorators/auth.decorators';
import { AuthUser } from '../types/auth-user';

/** Global, runs after JwtAuthGuard. Services still enforce object-level scope; this is the coarse gate. */
@Injectable()
export class PermissionsGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly ac: AccessControlService,
    @Inject(APP_ENV) private readonly env: Env,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const targets = [ctx.getHandler(), ctx.getClass()];
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, targets)) return true;
    const required =
      this.reflector.getAllAndOverride<string[] | undefined>(PERMISSIONS, targets) ?? [];
    const stepUp = this.reflector.getAllAndOverride<boolean | undefined>(STEP_UP, targets) ?? false;
    const user = ctx.switchToHttp().getRequest<Request & { user?: AuthUser }>().user;
    if (!user) throw new ForbiddenException();

    const req = ctx.switchToHttp().getRequest<Request>();
    const types = this.reflector.getAllAndOverride<AuthUser['type'][] | undefined>(
      USER_TYPES,
      targets,
    );
    if (types && !types.includes(user.type)) throw new ForbiddenException();
    // Defence in depth: anything under /admin is staff-only regardless of how the route was annotated.
    if (/^\/api\/v\d+\/admin(\/|$|\?)/i.test(req.originalUrl ?? '') && user.type !== 'STAFF')
      throw new ForbiddenException();

    if (required.length > 0) {
      const have = await this.ac.permissionsOf(user.id);
      if (!required.every((p) => have.has(p))) throw new ForbiddenException('Missing permission');
    }
    if (stepUp && !this.env.DEV_STAFF_PASSWORD_ONLY) {
      const age = user.mfaAt === null ? Infinity : Date.now() / 1000 - user.mfaAt;
      if (age > this.env.STEP_UP_WINDOW_SECONDS) {
        throw new ForbiddenException({
          message: 'Step-up authentication required',
          code: 'STEP_UP_REQUIRED',
        });
      }
    }
    return true;
  }
}
