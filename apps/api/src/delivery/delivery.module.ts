import { Module } from '@nestjs/common';
import { DatabaseModule } from '../database/database.module';
import { TrustSafetyModule } from '../trust-safety/trust-safety.module';
import { DeliveryController, EmailWebhookController, MetaWhatsAppWebhookController, TwilioStatusController } from './delivery.controller';
import { DeliveryService } from './delivery.service';
import { MetaWhatsAppProvider, SMS_PROVIDER, TwilioSmsProvider, WHATSAPP_PROVIDER } from './sms-provider';
import { BrevoEmailProvider, EMAIL_PROVIDERS, Smtp2GoEmailProvider } from './email-providers';

@Module({
  imports: [DatabaseModule, TrustSafetyModule],
  controllers: [DeliveryController, TwilioStatusController, MetaWhatsAppWebhookController, EmailWebhookController],
  providers: [DeliveryService, { provide: SMS_PROVIDER, useClass: TwilioSmsProvider }, { provide: WHATSAPP_PROVIDER, useClass: MetaWhatsAppProvider },
    { provide: EMAIL_PROVIDERS, useFactory: () => [new BrevoEmailProvider(), new Smtp2GoEmailProvider()] }],
  exports: [DeliveryService],
})
export class DeliveryModule {}
