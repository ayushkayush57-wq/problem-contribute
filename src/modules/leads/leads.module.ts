import { Module } from '@nestjs/common';
import { ApplicationsModule } from '../applications/applications.module';
import { FraudModule } from '../fraud/fraud.module';
import { TrackingModule } from '../tracking/tracking.module';
import { ProductsModule } from '../products/products.module';
import { AssignmentService } from './assignment.service';
import { LeadJobs } from './leads.jobs';
import { LeadsAdminController, LeadsPublicController } from './leads.controller';
import { LeadsService } from './leads.service';
import { PartnerRoutingService } from './partner-routing.service';
import { PartnerWebhookController } from './partner-webhook.controller';
import { PartnerWebhookService } from './partner-webhook.service';

@Module({
  imports: [ProductsModule, ApplicationsModule, TrackingModule, FraudModule],
  controllers: [LeadsPublicController, LeadsAdminController, PartnerWebhookController],
  providers: [
    LeadsService,
    AssignmentService,
    PartnerRoutingService,
    PartnerWebhookService,
    LeadJobs,
  ],
  exports: [LeadsService, AssignmentService, PartnerRoutingService, PartnerWebhookService],
})
export class LeadsModule {}
