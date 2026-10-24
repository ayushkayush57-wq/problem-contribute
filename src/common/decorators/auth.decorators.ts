import { createParamDecorator, ExecutionContext, SetMetadata } from '@nestjs/common';
import type { Request } from 'express';
import { AuthUser } from '../types/auth-user';

export const IS_PUBLIC = 'isPublic';
export const PERMISSIONS = 'permissions';
export const STEP_UP = 'stepUp';
export const USER_TYPES = 'userTypes';

export const Public = (): MethodDecorator & ClassDecorator => SetMetadata(IS_PUBLIC, true);
/** All listed permissions are required. */
export const RequirePermissions = (...p: string[]): MethodDecorator & ClassDecorator =>
  SetMetadata(PERMISSIONS, p);
/** Restricts a route to the listed principal types (checked after authentication). */
export const UserTypes = (...t: AuthUser['type'][]): MethodDecorator & ClassDecorator =>
  SetMetadata(USER_TYPES, t);
/** Requires MFA verified within STEP_UP_WINDOW_SECONDS. */
export const RequireStepUp = (): MethodDecorator & ClassDecorator => SetMetadata(STEP_UP, true);

export const CurrentUser = createParamDecorator((_: unknown, ctx: ExecutionContext): AuthUser => {
  const req = ctx.switchToHttp().getRequest<Request & { user?: AuthUser }>();
  if (!req.user) throw new Error('CurrentUser used on an unauthenticated route');
  return req.user;
});

export interface ClientCtx {
  ip?: string;
  userAgent?: string;
  requestId?: string;
}

export const ClientInfo = createParamDecorator((_: unknown, ctx: ExecutionContext): ClientCtx => {
  const req = ctx.switchToHttp().getRequest<Request>();
  return {
    ip: req.ip,
    userAgent: req.headers['user-agent']?.slice(0, 255),
    requestId: req.id ? String(req.id) : undefined,
  };
});
