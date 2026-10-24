import { Module } from '@nestjs/common';
import {
  CmsAdminController,
  ContentPublicController,
  MediaController,
  SeoController,
} from './cms.controller';
import { ContentService } from './content.service';

@Module({
  controllers: [CmsAdminController, MediaController, ContentPublicController, SeoController],
  providers: [ContentService],
  exports: [ContentService],
})
export class CmsModule {}
