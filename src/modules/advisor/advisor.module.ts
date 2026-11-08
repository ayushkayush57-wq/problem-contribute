import { Module } from '@nestjs/common';
import { CxModule } from '../cx/cx.module';
import { LeadsModule } from '../leads/leads.module';
import { AdvisorController } from './advisor.controller';
import { AdvisorService } from './advisor.service';

/** Unified advisor work queue, call notes, dispositions and next actions (wave 2, agent C). */
@Module({
  imports: [LeadsModule, CxModule],
  controllers: [AdvisorController],
  providers: [AdvisorService],
})
export class AdvisorModule {}
