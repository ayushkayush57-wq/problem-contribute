import { Module } from '@nestjs/common';
import { LockerController } from './locker.controller';
import { LockerService } from './locker.service';
import { RemindersService } from './reminders.service';

/** Customer-owned policy locker, loan tracker and reminders (wave 2, agent C). */
@Module({
  controllers: [LockerController],
  providers: [LockerService, RemindersService],
  exports: [LockerService, RemindersService],
})
export class LockerModule {}
