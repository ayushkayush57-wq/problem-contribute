import { Module } from '@nestjs/common';
import {
  CreditAdminController,
  CreditController,
  CreditGuideController,
} from './credit.controller';
import { CreditService } from './credit.service';

@Module({
  controllers: [CreditController, CreditGuideController, CreditAdminController],
  providers: [CreditService],
  exports: [CreditService],
})
export class CreditModule {}
