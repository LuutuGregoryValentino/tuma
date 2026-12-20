import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { TrustSafetyAdminController, TrustSafetyController } from './trust-safety.controller';
import { TrustSafetyService } from './trust-safety.service';

@Module({ imports: [DatabaseModule], controllers: [TrustSafetyController, TrustSafetyAdminController], providers: [TrustSafetyService], exports: [TrustSafetyService] })
export class TrustSafetyModule {}
