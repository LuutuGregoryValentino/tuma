import { Module } from '@nestjs/common';
import { DatabaseModule } from './database/database.module';
import { HealthController } from './health.controller';
import { AuthModule } from './auth/auth.module';
import { ContactsModule } from './contacts/contacts.module';

@Module({ imports: [DatabaseModule, AuthModule, ContactsModule], controllers: [HealthController] })
export class AppModule {}
