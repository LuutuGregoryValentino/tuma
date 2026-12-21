import { Body, Controller, Get, Headers, Param, ParseUUIDPipe, Post, Query, UseGuards, ForbiddenException, ServiceUnavailableException } from '@nestjs/common';
import { IsBoolean } from 'class-validator';
import { AuthenticationGuard } from '../auth/authentication.guard';
import { CurrentUser } from '../auth/auth.controller';
import type { AuthenticatedRequest } from '../auth/authenticated-user';
import { getApiEnv } from '../common/env';
import { DeliveryService } from './delivery.service';
import { verifyTwilioSignature } from './sms-provider';

class DispatchConfirmationDto { @IsBoolean() confirmed!: boolean; }

@Controller('campaigns/:id/sms')
@UseGuards(AuthenticationGuard)
export class DeliveryController {
  constructor(private readonly delivery: DeliveryService) {}
  @Get('preview') preview(@CurrentUser() user: AuthenticatedRequest['user'], @Param('id', ParseUUIDPipe) id: string) { return this.delivery.preview(user.id, id); }
  @Post('dispatch') dispatch(@CurrentUser() user: AuthenticatedRequest['user'], @Param('id', ParseUUIDPipe) id: string, @Body() body: DispatchConfirmationDto) { return this.delivery.dispatch(user.id, id, body.confirmed); }
  @Get('progress') progress(@CurrentUser() user: AuthenticatedRequest['user'], @Param('id', ParseUUIDPipe) id: string) { return this.delivery.progress(user.id, id); }
}

@Controller('webhooks/twilio/sms')
export class TwilioStatusController {
  constructor(private readonly delivery: DeliveryService) {}
  @Post()
  async status(@Body() body: Record<string, unknown>, @Headers('x-twilio-signature') signature: string, @Query('deliveryId', new ParseUUIDPipe({ optional: true })) deliveryId?: string) {
    const env = getApiEnv();
    if (!deliveryId || !env.TWILIO_AUTH_TOKEN || !env.SMS_STATUS_CALLBACK_URL) throw new ServiceUnavailableException('SMS status verification is not configured.');
    const params = Object.fromEntries(Object.entries(body).map(([key, value]) => [key, String(value)]));
    const url = new URL(env.SMS_STATUS_CALLBACK_URL); url.searchParams.set('deliveryId', deliveryId);
    if (!verifyTwilioSignature(env.TWILIO_AUTH_TOKEN, signature, url.toString(), params)) throw new ForbiddenException('Invalid provider signature.');
    return this.delivery.acceptTwilioStatus(deliveryId, params);
  }
}
