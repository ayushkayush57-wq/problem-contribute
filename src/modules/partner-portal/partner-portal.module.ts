import { Module } from '@nestjs/common';
import { CxModule } from '../cx/cx.module';
import { LeadsModule } from '../leads/leads.module';
import { PartnerApiController } from './partner-api.controller';
import { PartnerBillingService } from './partner-billing.service';
import { PartnerContextService } from './partner-context.service';
import { PartnerFeedsService } from './partner-feeds.service';
import { PartnerKeysService } from './partner-keys.service';
import { PartnerOpsController } from './partner-ops.controller';
import { PartnerAuthController, PartnerPortalController } from './partner-portal.controller';
import { PartnerReviewsController } from './partner-reviews.controller';
import { PartnerPortalService } from './partner-portal.service';
import { PartnerUsersService } from './partner-users.service';

/** E12: lender / insurer portal, machine API, rate feeds, invoices and reconciliation. */
@Module({
  imports: [LeadsModule, CxModule],
  controllers: [
    PartnerAuthController,
    PartnerPortalController,
    PartnerApiController,
    PartnerOpsController,
    PartnerReviewsController,
  ],
  providers: [
    PartnerContextService,
    PartnerPortalService,
    PartnerUsersService,
    PartnerKeysService,
    PartnerFeedsService,
    PartnerBillingService,
  ],
})
export class PartnerPortalModule {}
