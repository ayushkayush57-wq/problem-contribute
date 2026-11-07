import { Global, Module } from '@nestjs/common';
import {
  NotificationEvents,
  NotificationPreferencesController,
  NotificationsAdminController,
} from './notifications.controller';
import { NotificationsService } from './notifications.service';
import { CommsPolicyService } from './comms-policy.service';
import { OrchestratorService } from './orchestrator.service';

@Global()
@Module({
  controllers: [NotificationsAdminController, NotificationPreferencesController],
  providers: [NotificationsService, NotificationEvents, CommsPolicyService, OrchestratorService],
  exports: [NotificationsService, CommsPolicyService, OrchestratorService],
})
export class NotificationsModule {}
