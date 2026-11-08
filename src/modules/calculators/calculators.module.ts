import { Module } from '@nestjs/common';
import { CalculatorsController } from './calculators.controller';
import { CalculatorsToolsController } from './calculators.tools.controller';

@Module({ controllers: [CalculatorsController, CalculatorsToolsController] })
export class CalculatorsModule {}
