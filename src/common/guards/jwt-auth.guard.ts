import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import type { Request } from 'express';
import { PrismaService } from '../../infrastructure/database/prisma.service';
import { IS_PUBLIC } from '../decorators/auth.decorators';
import { AccessTokenClaims, AuthUser } from '../types/auth-user';

/** Global. Verifies the JWT and that the server-side session and user are still valid (instant revocation). */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    if (this.reflector.getAllAndOverride<boolean>(IS_PUBLIC, [ctx.getHandler(), ctx.getClass()]))
      return true;
    const req = ctx.switchToHttp().getRequest<Request & { user?: AuthUser }>();
    const header = req.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice(7) : undefined;
    if (!token) throw new UnauthorizedException();

    let claims: AccessTokenClaims;
    try {
      claims = await this.jwt.verifyAsync<AccessTokenClaims>(token, { algorithms: ['HS256'] });
    } catch {
      throw new UnauthorizedException();
    }
    if (claims.use !== 'access') throw new UnauthorizedException();

    const session = await this.prisma.userSession.findUnique({
      where: { id: claims.sid },
      select: {
        revokedAt: true,
        expiresAt: true,
        userId: true,
        mfaVerifiedAt: true,
        user: { select: { status: true, type: true } },
      },
    });
    if (
      !session ||
      session.userId !== claims.sub ||
      session.revokedAt ||
      session.expiresAt < new Date() ||
      session.user.status !== 'ACTIVE'
    ) {
      throw new UnauthorizedException();
    }
    req.user = {
      id: claims.sub,
      type: session.user.type,
      sessionId: claims.sid,
      mfaAt: session.mfaVerifiedAt ? Math.floor(session.mfaVerifiedAt.getTime() / 1000) : null,
    };
    return true;
  }
}
