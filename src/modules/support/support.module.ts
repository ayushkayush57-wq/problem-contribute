import { Module } from '@nestjs/common';
import {
  SupportAdminController,
  SupportCustomerController,
  SupportPublisherController,
} from './support.controller';
import { SupportService } from './support.service';

@Module({
  controllers: [SupportCustomerController, SupportPublisherController, SupportAdminController],
  providers: [SupportService],
})
export class SupportModule {}
