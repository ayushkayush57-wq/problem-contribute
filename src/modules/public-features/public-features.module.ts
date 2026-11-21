import { Module } from '@nestjs/common';
import { PublicFeaturesController } from './public-features.controller';

@Module({ controllers: [PublicFeaturesController] })
export class PublicFeaturesModule {}
