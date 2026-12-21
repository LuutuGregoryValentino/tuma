import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { TrustSafetyAdminController, TrustSafetyController } from './trust-safety.controller';
import { TrustSafetyService } from './trust-safety.service';
import { AbuseReportsAdminController, RecipientAbuseReportsController } from './abuse-reports.controller';
import { AbuseReportsService } from './abuse-reports.service';

@Module({
  imports: [DatabaseModule],
  controllers: [TrustSafetyController, TrustSafetyAdminController, RecipientAbuseReportsController, AbuseReportsAdminController],
  providers: [TrustSafetyService, AbuseReportsService],
  exports: [TrustSafetyService],
})
export class TrustSafetyModule {}
