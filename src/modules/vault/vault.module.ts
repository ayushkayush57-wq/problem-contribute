import { Module } from '@nestjs/common';
import { VaultAdminController, VaultController, VaultShareController } from './vault.controller';
import { VaultService } from './vault.service';

@Module({
  controllers: [VaultController, VaultShareController, VaultAdminController],
  providers: [VaultService],
  exports: [VaultService],
})
export class VaultModule {}
