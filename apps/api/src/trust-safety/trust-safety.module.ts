import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { TrustSafetyController } from './trust-safety.controller';
import { TrustSafetyService } from './trust-safety.service';

@Module({ imports: [DatabaseModule], controllers: [TrustSafetyController], providers: [TrustSafetyService], exports: [TrustSafetyService] })
export class TrustSafetyModule {}
