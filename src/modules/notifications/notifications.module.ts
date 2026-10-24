import { Global, Module } from '@nestjs/common';
import {
  NotificationEvents,
  NotificationPreferencesController,
  NotificationsAdminController,
} from './notifications.controller';
import { NotificationsService } from './notifications.service';

@Global()
@Module({
  controllers: [NotificationsAdminController, NotificationPreferencesController],
  providers: [NotificationsService, NotificationEvents],
  exports: [NotificationsService],
})
export class NotificationsModule {}
