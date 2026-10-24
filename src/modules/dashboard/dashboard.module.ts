import { Module } from '@nestjs/common';
import { AnalyticsModule } from '../analytics/analytics.module';
import { CommissionsModule } from '../commissions/commissions.module';
import { DashboardController } from './dashboard.controller';

@Module({ imports: [CommissionsModule, AnalyticsModule], controllers: [DashboardController] })
export class DashboardModule {}
