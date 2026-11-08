import { Module } from '@nestjs/common';
import { LeadsModule } from '../leads/leads.module';
import { ProductsModule } from '../products/products.module';
import { DraftsService } from './drafts.service';
import {
  EligibilityAdminController,
  EligibilityCustomerController,
  EligibilityPublicController,
} from './eligibility.controller';
import { EligibilityService } from './eligibility.service';
import { RulesService } from './rules.service';

@Module({
  imports: [ProductsModule, LeadsModule],
  controllers: [
    EligibilityPublicController,
    EligibilityCustomerController,
    EligibilityAdminController,
  ],
  providers: [EligibilityService, RulesService, DraftsService],
  exports: [EligibilityService],
})
export class EligibilityModule {}
