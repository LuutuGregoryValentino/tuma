import { Module } from '@nestjs/common';
import { DatabaseModule } from './database/database.module';
import { HealthController } from './health.controller';
import { AuthModule } from './auth/auth.module';
import { ContactsModule } from './contacts/contacts.module';
import { CampaignsModule } from './campaigns/campaigns.module';
import { TrustSafetyModule } from './trust-safety/trust-safety.module';

@Module({ imports: [DatabaseModule, AuthModule, ContactsModule, CampaignsModule, TrustSafetyModule], controllers: [HealthController] })
export class AppModule {}
