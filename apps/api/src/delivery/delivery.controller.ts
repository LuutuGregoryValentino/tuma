import { Body, Controller, Get, Headers, Param, ParseUUIDPipe, Post, Query, Req, UseGuards, ForbiddenException, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import type { IncomingMessage } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import { IsBoolean } from 'class-validator';
import { AuthenticationGuard } from '../auth/authentication.guard';
import { CurrentUser } from '../auth/auth.controller';
import type { AuthenticatedRequest } from '../auth/authenticated-user';
import { getApiEnv } from '../common/env';
import { DeliveryService } from './delivery.service';
import { verifyMetaWebhookSignature, verifyTwilioSignature } from './sms-provider';

class DispatchConfirmationDto { @IsBoolean() confirmed!: boolean; }

@Controller('campaigns/:id/sms')
@UseGuards(AuthenticationGuard)
export class DeliveryController {
  constructor(private readonly delivery: DeliveryService) {}
  @Get('preview') preview(@CurrentUser() user: AuthenticatedRequest['user'], @Param('id', ParseUUIDPipe) id: string) { return this.delivery.preview(user.id, id); }
  @Post('dispatch') dispatch(@CurrentUser() user: AuthenticatedRequest['user'], @Param('id', ParseUUIDPipe) id: string, @Body() body: DispatchConfirmationDto) { return this.delivery.dispatch(user.id, id, body.confirmed); }
  @Get('progress') progress(@CurrentUser() user: AuthenticatedRequest['user'], @Param('id', ParseUUIDPipe) id: string) { return this.delivery.progress(user.id, id); }
  @Get('whatsapp/preview') previewWhatsApp(@CurrentUser() user: AuthenticatedRequest['user'], @Param('id', ParseUUIDPipe) id: string) { return this.delivery.preview(user.id, id, 'whatsapp'); }
  @Post('whatsapp/dispatch') dispatchWhatsApp(@CurrentUser() user: AuthenticatedRequest['user'], @Param('id', ParseUUIDPipe) id: string, @Body() body: DispatchConfirmationDto) { return this.delivery.dispatch(user.id, id, body.confirmed, 'whatsapp'); }
  @Get('whatsapp/progress') progressWhatsApp(@CurrentUser() user: AuthenticatedRequest['user'], @Param('id', ParseUUIDPipe) id: string) { return this.delivery.progress(user.id, id, 'whatsapp'); }
  @Get('email/preview') previewEmail(@CurrentUser() user: AuthenticatedRequest['user'], @Param('id', ParseUUIDPipe) id: string) { return this.delivery.preview(user.id, id, 'email'); }
  @Post('email/dispatch') dispatchEmail(@CurrentUser() user: AuthenticatedRequest['user'], @Param('id', ParseUUIDPipe) id: string, @Body() body: DispatchConfirmationDto) { return this.delivery.dispatch(user.id, id, body.confirmed, 'email'); }
  @Get('email/progress') progressEmail(@CurrentUser() user: AuthenticatedRequest['user'], @Param('id', ParseUUIDPipe) id: string) { return this.delivery.progress(user.id, id, 'email'); }
}

@Controller('webhooks/meta/whatsapp')
export class MetaWhatsAppWebhookController {
  constructor(private readonly delivery: DeliveryService) {}

  @Get()
  verify(@Query('hub.mode') mode: string, @Query('hub.verify_token') token: string, @Query('hub.challenge') challenge: string) {
    const expected = getApiEnv().META_WHATSAPP_VERIFY_TOKEN;
    if (!expected || mode !== 'subscribe' || token !== expected || !challenge) throw new UnauthorizedException('Webhook verification failed.');
    return challenge;
  }

  @Post()
  async status(@Req() request: IncomingMessage & { rawBody?: Buffer }, @Headers('x-hub-signature-256') signature: string, @Body() body: unknown) {
    const secret = getApiEnv().META_WHATSAPP_APP_SECRET;
    if (!secret || !request.rawBody || !verifyMetaWebhookSignature(secret, request.rawBody, signature)) throw new ForbiddenException('Invalid WhatsApp webhook signature.');
    const root = body as { entry?: Array<{ changes?: Array<{ value?: { statuses?: Array<{ id?: unknown; status?: unknown; timestamp?: unknown; errors?: Array<{ code?: unknown }> }> } }> }> };
    const statuses = root.entry?.flatMap((entry) => entry.changes?.flatMap((change) => change.value?.statuses ?? []) ?? []) ?? [];
    const results = [];
    for (const item of statuses) {
      if (typeof item.id !== 'string' || typeof item.status !== 'string' || typeof item.timestamp !== 'string') continue;
      const errorCode = item.errors?.[0]?.code;
      results.push(await this.delivery.acceptMetaStatus(item.id, item.status, item.timestamp, errorCode === undefined ? undefined : String(errorCode)));
    }
    return { accepted: true, processed: results.length };
  }
}

@Controller('webhooks/email')
export class EmailWebhookController {
  constructor(private readonly delivery: DeliveryService) {}
  @Post(':provider')
  async status(@Param('provider') provider: string, @Headers('x-tuma-webhook-secret') secret: string, @Headers('authorization') authorization: string, @Body() body: Record<string, unknown>) {
    const expected = getApiEnv().EMAIL_WEBHOOK_SECRET;
    const provided = secret || (authorization?.startsWith('Bearer ') ? authorization.slice(7) : '');
    const given = Buffer.from(provided ?? ''); const wanted = Buffer.from(expected ?? '');
    if (!expected || given.length !== wanted.length || !timingSafeEqual(given, wanted)) throw new ForbiddenException('Invalid email webhook credentials.');
    if (!['brevo','smtp2go'].includes(provider)) throw new UnauthorizedException('Email provider is invalid.');
    const reference = String(body['message-id'] ?? body.message_id ?? body.email_id ?? '');
    const raw = String(body.event ?? body.type ?? '');
    const timestamp = String(body.ts_event ?? body.timestamp ?? body.date ?? Date.now());
    const status = ['delivered'].includes(raw.toLowerCase()) ? 'delivered' : ['processed','sent'].includes(raw.toLowerCase()) ? 'sent' : ['bounce','hardbounce','softbounce','blocked','invalid','reject'].includes(raw.toLowerCase()) ? 'failed' : '';
    if (!reference || !status) return { accepted: true, ignored: true };
    return this.delivery.acceptEmailStatus(provider as 'brevo' | 'smtp2go', reference, status, timestamp);
  }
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
