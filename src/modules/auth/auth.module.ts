import { Global, Module } from '@nestjs/common';
import { JwtModule } from '@nestjs/jwt';
import { APP_ENV } from '../../config/config.module';
import { Env } from '../../config/env';
import { AuthController } from './auth.controller';
import { AccountRecoveryService } from './account-recovery.service';
import { AuthService } from './auth.service';

@Global()
@Module({
  imports: [
    JwtModule.registerAsync({
      inject: [APP_ENV],
      useFactory: (env: Env) => ({ secret: env.JWT_SECRET, signOptions: { algorithm: 'HS256' } }),
    }),
  ],
  controllers: [AuthController],
  providers: [AuthService, AccountRecoveryService],
  exports: [AuthService, AccountRecoveryService, JwtModule],
})
export class AuthModule {}
