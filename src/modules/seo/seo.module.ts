import { Module } from '@nestjs/common';
import { CmsModule } from '../cms/cms.module';
import { DiscoveryModule } from '../discovery/discovery.module';
import { ProductsModule } from '../products/products.module';
import { SeoContentService } from './seo-content.service';
import { SeoController } from './seo.controller';
import { SeoService } from './seo.service';

@Module({
  imports: [CmsModule, DiscoveryModule, ProductsModule],
  controllers: [SeoController],
  providers: [SeoService, SeoContentService],
  exports: [SeoService, SeoContentService],
})
export class SeoModule {}
