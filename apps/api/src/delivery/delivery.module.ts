import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { TrustSafetyModule } from '../trust-safety/trust-safety.module';
import { DeliveryController, MetaWhatsAppWebhookController, TwilioStatusController } from './delivery.controller';
import { DeliveryService } from './delivery.service';
import { MetaWhatsAppProvider, SMS_PROVIDER, TwilioSmsProvider, WHATSAPP_PROVIDER } from './sms-provider';

@Module({
  imports: [DatabaseModule, TrustSafetyModule],
  controllers: [DeliveryController, TwilioStatusController, MetaWhatsAppWebhookController],
  providers: [DeliveryService, { provide: SMS_PROVIDER, useClass: TwilioSmsProvider }, { provide: WHATSAPP_PROVIDER, useClass: MetaWhatsAppProvider }],
  exports: [DeliveryService],
})
export class DeliveryModule {}
