import { Module } from '@nestjs/common';
import { DatabaseModule } from './database/database.module';
import { HealthController } from './health.controller';
import { AuthModule } from './auth/auth.module';
import { ContactsModule } from './contacts/contacts.module';
import { CampaignsModule } from './campaigns/campaigns.module';
import { TrustSafetyModule } from './trust-safety/trust-safety.module';
import { DeliveryModule } from './delivery/delivery.module';
import { ReportsModule } from './reports/reports.module';

@Module({ imports: [DatabaseModule, AuthModule, ContactsModule, CampaignsModule, TrustSafetyModule, DeliveryModule, ReportsModule], controllers: [HealthController] })
export class AppModule {}
