import { Global, Module } from '@nestjs/common';
import { CryptoService } from './crypto.service';
import { PiiService } from './pii.service';

@Global()
@Module({ providers: [CryptoService, PiiService], exports: [CryptoService, PiiService] })
export class CryptoModule {}
