import {
  Controller,
  Headers,
  HttpCode,
  Param,
  Post,
  Req,
  UnauthorizedException,
} from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import type { Request } from 'express';
import { Public } from '../../common/decorators/auth.decorators';
import { PartnerWebhookService } from './partner-webhook.service';

@ApiTags('webhooks')
@Controller({ path: 'webhooks/partners', version: '1' })
export class PartnerWebhookController {
  constructor(private readonly hooks: PartnerWebhookService) {}

  /** HMAC-authenticated, replay-safe (timestamp window + unique event id), idempotent. */
  @Public()
  @Post(':partnerPublicId/events')
  @HttpCode(202)
  @Throttle({ default: { limit: 600, ttl: 60_000 } })
  async events(
    @Param('partnerPublicId') partnerPublicId: string,
    @Headers('x-signature') signature: string | undefined,
    @Req() req: Request & { rawBody?: Buffer },
  ) {
    if (!req.rawBody) throw new UnauthorizedException();
    const { partnerId } = await this.hooks.authenticate(partnerPublicId, signature, req.rawBody);
    const ev = this.hooks.validateShape(req.body);
    return { data: await this.hooks.handle(partnerId, ev) };
  }
}
