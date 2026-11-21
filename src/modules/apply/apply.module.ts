import { Module } from '@nestjs/common';
import { ApplyAdminController } from './apply-admin.controller';
import { ApplyController, GoController, MeApplyController } from './apply.controller';
import { ApplyService } from './apply.service';

@Module({
  controllers: [ApplyController, MeApplyController, GoController, ApplyAdminController],
  providers: [ApplyService],
  exports: [ApplyService],
})
export class ApplyModule {}
