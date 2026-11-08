import { Module } from '@nestjs/common';
import {
  CmsAdminController,
  ContentPublicController,
  MediaController,
  SeoController,
} from './cms.controller';
import { ContentService } from './content.service';
import { TranslationsAdminController } from './translations.controller';
import { DiscoveryModule } from '../discovery/discovery.module';

@Module({
  imports: [DiscoveryModule],
  controllers: [
    CmsAdminController,
    MediaController,
    ContentPublicController,
    SeoController,
    TranslationsAdminController,
  ],
  providers: [ContentService],
  exports: [ContentService],
})
export class CmsModule {}
