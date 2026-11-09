import { Module } from '@nestjs/common';
import { CreditModule } from '../credit/credit.module';
import { ErasureAdminController, ErasureCustomerController } from './erasure.controller';
import { ErasureService } from './erasure.service';

@Module({
  imports: [CreditModule],
  controllers: [ErasureAdminController, ErasureCustomerController],
  providers: [ErasureService],
  exports: [ErasureService],
})
export class ErasureModule {}
