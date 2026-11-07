import { Module } from '@nestjs/common';
import { DiscoveryModule } from '../discovery/discovery.module';
import { ProductsModule } from '../products/products.module';
import { PriceAlertsController, RatesPublicController } from './rates.controller';
import { RatesService } from './rates.service';

@Module({
  imports: [ProductsModule, DiscoveryModule],
  controllers: [RatesPublicController, PriceAlertsController],
  providers: [RatesService],
  exports: [RatesService],
})
export class RatesModule {}
