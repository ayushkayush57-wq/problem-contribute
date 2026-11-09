import { Module } from '@nestjs/common';
import {
  EmployerVerificationAdminController,
  EmployerVerificationCustomerController,
} from './employer-verification.controller';
import { EmployerVerificationService } from './employer-verification.service';

@Module({
  controllers: [EmployerVerificationCustomerController, EmployerVerificationAdminController],
  providers: [EmployerVerificationService],
  exports: [EmployerVerificationService],
})
export class EmployerVerificationModule {}
