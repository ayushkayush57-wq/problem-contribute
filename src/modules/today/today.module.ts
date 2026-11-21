import { Module } from '@nestjs/common';
import { CatalogDataModule } from '../catalog-data/catalog-data.module';
import { TodayController } from './today.controller';
import { TodayService } from './today.service';

@Module({ imports: [CatalogDataModule], controllers: [TodayController], providers: [TodayService] })
export class TodayModule {}
