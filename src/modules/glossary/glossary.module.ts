import { Module } from '@nestjs/common';
import {
  GlossaryAdminController,
  GlossaryPublicController,
  GlossaryService,
} from './glossary.controller';

@Module({
  controllers: [GlossaryPublicController, GlossaryAdminController],
  providers: [GlossaryService],
  exports: [GlossaryService],
})
export class GlossaryModule {}
