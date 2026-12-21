import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { ForbiddenException, ConflictException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { DeliveryController } from '../dist/delivery/delivery.controller.js';
import { DeliveryService, deliveryFailureDisposition, shouldAdvanceDeliveryStatus, smsExclusionReasons } from '../dist/delivery/delivery.service.js';
import { MetaWhatsAppProvider, TwilioSmsProvider, verifyMetaWebhookSignature, verifyTwilioSignature } from '../dist/delivery/sms-provider.js';

const id = '10000000-0000-4000-8000-000000000001';

test('eligibility excludes archived, non-consenting and suppressed recipients independently', () => {
  assert.deepEqual(smsExclusionReasons({ assigned: true, archived: true, phone: '+256700123456', state: 'opted_in', suppressed: false }), ['Contact is archived']);
  assert.deepEqual(smsExclusionReasons({ assigned: true, archived: false, phone: '+256700123456', state: 'opted_out', suppressed: true }), ['SMS consent withdrawn', 'Recipient is suppressed for SMS']);
  assert.deepEqual(smsExclusionReasons({ assigned: false, archived: false, phone: null, state: null, suppressed: false }), ['Not assigned to SMS', 'No valid phone number', 'SMS consent not confirmed']);
});

test('retries only transient failures up to a cap; uncertain results remain unknown', () => {
  assert.equal(deliveryFailureDisposition('transient', 1), 'retry');
  assert.equal(deliveryFailureDisposition('transient', 4), 'failed');
  assert.equal(deliveryFailureDisposition('permanent', 1), 'failed');
  assert.equal(deliveryFailureDisposition('unknown', 1), 'unknown');
});

test('status reconciliation is monotonic and delivered cannot be downgraded', () => {
  assert.equal(shouldAdvanceDeliveryStatus('sent', 'sending'), false);
  assert.equal(shouldAdvanceDeliveryStatus('failed', 'sent'), false);
  assert.equal(shouldAdvanceDeliveryStatus('failed', 'delivered'), true);
  assert.equal(shouldAdvanceDeliveryStatus('sent', 'delivered'), true);
  assert.equal(shouldAdvanceDeliveryStatus('delivered', 'failed'), false);
});

test('valid Twilio signature is accepted and modified or invalid signatures are rejected', () => {
  const params = { MessageSid: 'SM' + 'a'.repeat(32), MessageStatus: 'delivered' };
  const url = 'https://api.example.com/api/v1/webhooks/twilio/sms?deliveryId=' + id;
  const signature = createHmac('sha1', 'test-token').update(url + 'MessageSid' + params.MessageSid + 'MessageStatus' + params.MessageStatus).digest('base64');
  assert.equal(verifyTwilioSignature('test-token', signature, url, params), true);
  assert.equal(verifyTwilioSignature('test-token', signature, url, { ...params, MessageStatus: 'failed' }), false);
  assert.equal(verifyTwilioSignature('wrong-token', signature, url, params), false);
});

test('dispatch rejects when the Trust and Safety gate does not authorize', async () => {
  process.env.DATABASE_URL ??= 'postgresql://example:example@localhost/example';
  process.env.INTERNAL_ASSERTION_PUBLIC_KEY ??= 'test';
  process.env.TWILIO_ACCOUNT_SID = 'AC' + 'a'.repeat(32); process.env.TWILIO_AUTH_TOKEN = 'token';
  process.env.TWILIO_FROM = 'Tuma'; process.env.SMS_STATUS_CALLBACK_URL = 'https://api.example.com/api/v1/webhooks/twilio/sms';
  const service = new DeliveryService({ transaction: async () => assert.fail('transaction must not run') }, { evaluateDispatchAuthorization: async () => ({ authorized: false, reason: 'risk_action_does_not_allow_dispatch' }) }, { send: async () => assert.fail('provider must not run') });
  await assert.rejects(service.dispatch(id, id, true), ForbiddenException);
});

test('duplicate campaign-recipient insertion is rejected instead of silently queuing twice', async () => {
  process.env.DATABASE_URL ??= 'postgresql://example:example@localhost/example';
  process.env.INTERNAL_ASSERTION_PUBLIC_KEY ??= 'test';
  const client = { query: async (sql) => {
    if (sql.includes('SELECT c.channels')) return { rows: [{ channels: ['sms'], content: 'Hello', status: 'draft', riskHeld: false, updatedAt: new Date(), accountStatus: 'active', riskAllows: true }], rowCount: 1 };
    if (sql.includes('SELECT r.contact_id')) return { rows: [{ contactId: id, phone: '+256700123456', state: 'opted_in', archived: false, suppressed: false, assigned: true }], rowCount: 1 };
    if (sql.includes('INSERT INTO sms_deliveries')) return { rows: [], rowCount: 0 };
    return { rows: [], rowCount: 1 };
  } };
  const database = { transaction: async (work) => work(client) };
  const trust = { evaluateDispatchAuthorization: async () => ({ authorized: true, reason: 'ok' }) };
  const service = new DeliveryService(database, trust, { send: async () => ({ providerReference: 'SM' + 'a'.repeat(32) }) });
  process.env.TWILIO_ACCOUNT_SID = 'AC' + 'a'.repeat(32); process.env.TWILIO_AUTH_TOKEN = 'token';
  process.env.TWILIO_FROM = 'Tuma'; process.env.SMS_STATUS_CALLBACK_URL = 'https://api.example.com/api/v1/webhooks/twilio/sms';
  await assert.rejects(service.dispatch(id, id, true), ConflictException);
});

test('delivery endpoints require authenticated requests', () => {
  assert.ok(Reflect.getMetadata(GUARDS_METADATA, DeliveryController)?.length);
});

test('Twilio adapter maps explicit throttling to retry and ambiguous outages or timeouts to unknown', async (t) => {
  process.env.TWILIO_ACCOUNT_SID = 'AC' + 'a'.repeat(32); process.env.TWILIO_AUTH_TOKEN = 'token';
  process.env.TWILIO_FROM_NUMBER = '+256700123456'; process.env.SMS_STATUS_CALLBACK_URL = 'https://api.example.com/api/v1/webhooks/twilio/sms';
  const originalFetch = globalThis.fetch;
  const provider = new TwilioSmsProvider();
  await t.test('429 is an explicit retryable rejection', async () => {
    globalThis.fetch = async () => new Response('', { status: 429 });
    await assert.rejects(provider.send({ destination: '+256700123456', content: 'hello', deliveryId: id }), (error) => error.kind === 'transient');
  });
  await t.test('5xx is unknown because provider acceptance is ambiguous', async () => {
    globalThis.fetch = async () => new Response('', { status: 503 });
    await assert.rejects(provider.send({ destination: '+256700123456', content: 'hello', deliveryId: id }), (error) => error.kind === 'unknown');
  });
  await t.test('network timeout or disconnect is unknown', async () => {
    globalThis.fetch = async () => { const error = new Error('socket'); error.name = 'AbortError'; throw error; };
    await assert.rejects(provider.send({ destination: '+256700123456', content: 'hello', deliveryId: id }), (error) => error.kind === 'unknown');
  });
  globalThis.fetch = originalFetch;
});

test('Meta WhatsApp adapter formats text requests and validates accepted message references', async (t) => {
  process.env.DATABASE_URL ??= 'postgresql://example:example@localhost/example';
  process.env.INTERNAL_ASSERTION_PUBLIC_KEY ??= 'test';
  process.env.META_WHATSAPP_ACCESS_TOKEN = 'test-token';
  process.env.META_WHATSAPP_PHONE_NUMBER_ID = '12345678901';
  process.env.META_WHATSAPP_API_VERSION = 'v27.0';
  const originalFetch = globalThis.fetch;
  const provider = new MetaWhatsAppProvider();
  await t.test('posts text only with credentials in the authorization header', async () => {
    globalThis.fetch = async (url, options) => {
      assert.match(url, /v27\.0\/12345678901\/messages$/);
      assert.equal(options.headers.authorization, 'Bearer test-token');
      const body = JSON.parse(options.body);
      assert.equal(body.type, 'text'); assert.equal(body.text.body, 'Hello'); assert.equal(body.to, '256700123456');
      return Response.json({ messages: [{ id: 'wamid.test123', message_status: 'accepted' }] });
    };
    assert.deepEqual(await provider.send({ destination: '+256700123456', content: 'Hello', deliveryId: id }), { providerReference: 'wamid.test123', status: 'sending' });
  });
  await t.test('provider rejection is permanent and an outage is unknown', async () => {
    globalThis.fetch = async () => new Response('', { status: 400 });
    await assert.rejects(provider.send({ destination: '+256700123456', content: 'Hello', deliveryId: id }), (error) => error.kind === 'permanent');
    globalThis.fetch = async () => new Response('', { status: 503 });
    await assert.rejects(provider.send({ destination: '+256700123456', content: 'Hello', deliveryId: id }), (error) => error.kind === 'unknown');
  });
  globalThis.fetch = originalFetch;
});

test('Meta webhook signature authenticates the exact raw body', () => {
  const body = Buffer.from('{"entry":[]}');
  const signature = `sha256=${createHmac('sha256', 'app-secret').update(body).digest('hex')}`;
  assert.equal(verifyMetaWebhookSignature('app-secret', body, signature), true);
  assert.equal(verifyMetaWebhookSignature('app-secret', Buffer.from('{"entry":[1]}'), signature), false);
  assert.equal(verifyMetaWebhookSignature('wrong-secret', body, signature), false);
});

test('Meta webhook event insertion deduplicates repeated status notifications', async () => {
  const client = { query: async (sql) => sql.startsWith('SELECT id,status FROM sms_deliveries')
    ? { rows: [{ id, status: 'sent' }], rowCount: 1 }
    : { rows: [], rowCount: 0 } };
  const service = new DeliveryService({ transaction: async (work) => work(client) }, {}, {}, {});
  assert.deepEqual(await service.acceptMetaStatus('wamid.example', 'delivered', '1797800000'), { accepted: true, duplicate: true });
});
