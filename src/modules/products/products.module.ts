import { Module } from '@nestjs/common';
import { CatalogController, CatalogQueries, ComparisonsController } from './catalog.public';
import { ProductsAdminController } from './products.controller';
import { ProductsService } from './products.service';

@Module({
  controllers: [ProductsAdminController, CatalogController, ComparisonsController],
  providers: [ProductsService, CatalogQueries],
  exports: [ProductsService, CatalogQueries],
})
export class ProductsModule {}
