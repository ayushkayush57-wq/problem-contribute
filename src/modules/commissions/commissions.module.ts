import { Module } from '@nestjs/common';
import { CommissionsAdminController, PortalCommissionsController } from './commissions.controller';
import { CommissionsService } from './commissions.service';
import { FinanceReportsService } from './finance-reports.service';
import { LedgerService } from './ledger.service';

@Module({
  controllers: [CommissionsAdminController, PortalCommissionsController],
  providers: [CommissionsService, LedgerService, FinanceReportsService],
  exports: [CommissionsService, LedgerService, FinanceReportsService],
})
export class CommissionsModule {}
