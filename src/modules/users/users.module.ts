import { Module } from '@nestjs/common';
import { AdminMeController, UsersController } from './users.controller';

@Module({ controllers: [UsersController, AdminMeController] })
export class UsersModule {}
