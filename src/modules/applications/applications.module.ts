import { Module } from '@nestjs/common';
import {
  ApplicationsAdminController,
  ApplicationsCustomerController,
  FilesController,
} from './applications.controller';
import { ApplicationsService } from './applications.service';

@Module({
  controllers: [ApplicationsAdminController, ApplicationsCustomerController, FilesController],
  providers: [ApplicationsService],
  exports: [ApplicationsService],
})
export class ApplicationsModule {}
