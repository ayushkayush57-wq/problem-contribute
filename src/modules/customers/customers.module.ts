import { Module } from '@nestjs/common';
import { CxModule } from '../cx/cx.module';
import { CustomerAuthService } from './customer-auth.service';
import { CustomerAuthController, MeController } from './customers.controller';
import { PrivacyAdminController } from './privacy-admin.controller';

@Module({
  imports: [CxModule],
  controllers: [CustomerAuthController, MeController, PrivacyAdminController],
  providers: [CustomerAuthService],
})
export class CustomersModule {}
