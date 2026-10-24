import { Module } from '@nestjs/common';
import { CustomerAuthService } from './customer-auth.service';
import { CustomerAuthController, MeController } from './customers.controller';
import { PrivacyAdminController } from './privacy-admin.controller';

@Module({
  controllers: [CustomerAuthController, MeController, PrivacyAdminController],
  providers: [CustomerAuthService],
})
export class CustomersModule {}
