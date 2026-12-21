import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { TrustSafetyModule } from '../trust-safety/trust-safety.module';
import { DeliveryController, TwilioStatusController } from './delivery.controller';
import { DeliveryService } from './delivery.service';
import { SMS_PROVIDER, TwilioSmsProvider } from './sms-provider';

@Module({
  imports: [DatabaseModule, TrustSafetyModule],
  controllers: [DeliveryController, TwilioStatusController],
  providers: [DeliveryService, { provide: SMS_PROVIDER, useClass: TwilioSmsProvider }],
  exports: [DeliveryService],
})
export class DeliveryModule {}
