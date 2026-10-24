import { Module } from '@nestjs/common';
import { PartnersModule } from '../partners/partners.module';
import { ProductsModule } from '../products/products.module';
import { ImportsController } from './imports.controller';
import { ImportsService } from './imports.service';

@Module({
  imports: [PartnersModule, ProductsModule],
  controllers: [ImportsController],
  providers: [ImportsService],
})
export class ImportsModule {}
