import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { AuthController } from './auth.controller';
import { AuthenticationGuard } from './authentication.guard';

@Module({ imports: [DatabaseModule], controllers: [AuthController], providers: [AuthenticationGuard] })
export class AuthModule {}
