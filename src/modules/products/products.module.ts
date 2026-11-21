import { Module } from '@nestjs/common';
import { CatalogController, CatalogQueries, ComparisonsController } from './catalog.public';
import { CatalogVisibility } from './catalog-visibility';
import { FigureService } from './figure.service';
import { ProductsAdminController } from './products.controller';
import { ValueController } from './value.controller';
import { ProductsService } from './products.service';

@Module({
  controllers: [ProductsAdminController, CatalogController, ComparisonsController, ValueController],
  providers: [ProductsService, CatalogQueries, FigureService, CatalogVisibility],
  exports: [ProductsService, CatalogQueries, FigureService, CatalogVisibility],
})
export class ProductsModule {}
