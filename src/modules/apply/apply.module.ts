import { Module } from '@nestjs/common';
import { LeadsModule } from '../leads/leads.module';
import { ApplyAdminController } from './apply-admin.controller';
import {
  ApplyController,
  ApplyPostbackController,
  GoController,
  MeApplyController,
} from './apply.controller';
import { ApplyService } from './apply.service';

@Module({
  imports: [LeadsModule],
  controllers: [
    ApplyController,
    ApplyPostbackController,
    MeApplyController,
    GoController,
    ApplyAdminController,
  ],
  providers: [ApplyService],
  exports: [ApplyService],
})
export class ApplyModule {}
