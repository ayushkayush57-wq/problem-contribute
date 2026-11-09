import {
  Body,
  Controller,
  Get,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
  Query,
  UseInterceptors,
} from '@nestjs/common';
import { ApiBearerAuth, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { Type } from 'class-transformer';
import {
  IsEmail,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  ClientCtx,
  ClientInfo,
  CurrentUser,
  RequirePermissions,
  UserTypes,
} from '../../common/decorators/auth.decorators';
import { AuthUser } from '../../common/types/auth-user';
import { NoStoreInterceptor } from '../../common/utils/no-store.interceptor';
import { CUSTOMER_METHODS, EmployerStatus, STAFF_METHODS } from './employer.rules';
import { EmployerVerificationService } from './employer-verification.service';

const perMinute = (): number => Number(process.env.THROTTLE_LOGIN_PER_MINUTE ?? 10);
const STATUSES = ['PENDING', 'IN_PROGRESS', 'VERIFIED', 'FAILED', 'WAIVED'];

class SubmitDto {
  @IsString() @Length(2, 100) employerName!: string;
  @IsIn(CUSTOMER_METHODS as unknown as string[]) method!: string;
  @IsOptional() @IsEmail() hrEmail?: string;
}
class DecisionDto {
  @IsIn(STATUSES) status!: EmployerStatus;
  @IsOptional() @IsIn(STAFF_METHODS as unknown as string[]) method?: string;
  @IsOptional() @IsString() @Length(3, 80) evidenceRef?: string;
  /** Shown to the customer on a verified, failed or waived result: no personal data, no internal remarks. */
  @IsOptional() @IsString() @MaxLength(500) note?: string;
}
class ListQuery {
  @IsOptional() @IsIn(STATUSES) status?: string;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) page?: number;
  @IsOptional() @Type(() => Number) @IsInt() @Min(1) @Max(100) pageSize?: number;
}

/** :id is the application publicId; not yours => 404. */
@ApiTags('employer-verification')
@ApiBearerAuth()
@UserTypes('CUSTOMER')
@Controller({ path: 'me/applications/:id/employer-verification', version: '1' })
@UseInterceptors(NoStoreInterceptor)
export class EmployerVerificationCustomerController {
  constructor(private readonly svc: EmployerVerificationService) {}

  @Get()
  async list(@Param('id') id: string, @CurrentUser() u: AuthUser) {
    return { data: await this.svc.listMine(u.id, id) };
  }

  @Post()
  @HttpCode(201)
  @Throttle({ default: { limit: perMinute, ttl: 60_000 } })
  async submit(
    @Param('id') id: string,
    @Body() dto: SubmitDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.svc.submit(u.id, id, dto, ci) };
  }
}

@ApiTags('employer-verification-admin')
@ApiBearerAuth()
@Controller({ path: 'admin/employer-verifications', version: '1' })
@UseInterceptors(NoStoreInterceptor)
export class EmployerVerificationAdminController {
  constructor(private readonly svc: EmployerVerificationService) {}

  @Get()
  @RequirePermissions('employer:verify')
  async list(@Query() q: ListQuery) {
    return this.svc.adminList({ status: q.status, page: q.page ?? 1, pageSize: q.pageSize ?? 25 });
  }

  @Post(':id/decision')
  @HttpCode(200)
  @RequirePermissions('employer:verify')
  async decide(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: DecisionDto,
    @CurrentUser() u: AuthUser,
    @ClientInfo() ci: ClientCtx,
  ) {
    return { data: await this.svc.decide(id, dto, u.id, ci) };
  }
}
