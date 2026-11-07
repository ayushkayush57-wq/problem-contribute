import { Module } from '@nestjs/common';
import { LeadsModule } from '../leads/leads.module';
import { InsuranceQuotesController } from './insurance-quotes.controller';
import { InsuranceQuotesService } from './insurance-quotes.service';

@Module({
  imports: [LeadsModule],
  controllers: [InsuranceQuotesController],
  providers: [InsuranceQuotesService],
  exports: [InsuranceQuotesService],
})
export class InsuranceQuotesModule {}
