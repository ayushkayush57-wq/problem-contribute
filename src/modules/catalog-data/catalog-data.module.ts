import { Module } from '@nestjs/common';
import { CatalogDataController } from './catalog-data.controller';
import { CatalogDataService } from './catalog-data.service';
import { WorkbookService } from './workbook.service';

@Module({
  controllers: [CatalogDataController],
  providers: [CatalogDataService, WorkbookService],
  exports: [CatalogDataService],
})
export class CatalogDataModule {}
