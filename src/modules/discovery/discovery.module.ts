import { Module } from '@nestjs/common';
import { ProductsModule } from '../products/products.module';
import { DiscoveryController } from './discovery.controller';
import { DiscoveryService } from './discovery.service';
import { LenderProfileAdminController } from './lender-profile.admin.controller';

@Module({
  imports: [ProductsModule],
  controllers: [DiscoveryController, LenderProfileAdminController],
  providers: [DiscoveryService],
  exports: [DiscoveryService],
})
export class DiscoveryModule {}
