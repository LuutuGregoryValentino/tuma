import test from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { ForbiddenException, ConflictException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { DeliveryController } from '../dist/delivery/delivery.controller.js';
import { DeliveryService, deliveryFailureDisposition, shouldAdvanceDeliveryStatus, shouldFallbackEmailProvider, smsExclusionReasons } from '../dist/delivery/delivery.service.js';
import { MetaWhatsAppProvider, TwilioSmsProvider, verifyMetaWebhookSignature, verifyTwilioSignature } from '../dist/delivery/sms-provider.js';
import { BrevoEmailProvider, Smtp2GoEmailProvider } from '../dist/delivery/email-providers.js';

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

test('email fallback is permitted only for explicit quota exhaustion', () => {
  assert.equal(shouldFallbackEmailProvider('quota_exhausted'), true);
  for (const kind of ['unknown','permanent','transient','provider_not_configured']) assert.equal(shouldFallbackEmailProvider(kind), false);
});

test('email delivery falls back only after Brevo explicitly rejects quota and never after an uncertain result', async () => {
  const calls=[]; const db={query:async(sql)=>{calls.push(sql);return{rows:[],rowCount:1};},transaction:async(work)=>work({query:async()=>({rows:[],rowCount:1})})};
  const brevo={providerName:'brevo',getMonthlyCycle:undefined,sendEmail:async()=>{calls.push('brevo');throw Object.assign(new Error('safe'),{kind:'quota_exhausted',safeCode:'quota_exhausted'});}};
  const smtp={providerName:'smtp2go',getMonthlyCycle:async()=>({used:10,limit:1000,start:new Date('2026-12-01T00:00:00Z'),end:new Date('2027-01-01T00:00:00Z')}),sendEmail:async()=>{calls.push('smtp2go');return{providerReference:'smtp-ref',status:'sending'};}};
  const service=new DeliveryService(db,{}, {}, {}, [brevo,smtp]);
  service.reserveQuota=async()=>true; service.finalizeQuota=async()=>{}; service.recordEmailAccepted=async(_id,provider,result)=>calls.push(`${provider}:${result.providerReference}`);
  assert.equal(await service.processEmail({id,destination:'person@example.com',content:'Hello',subject:'News',attemptCount:1,provider:'brevo'}),true);
  assert.deepEqual(calls.filter((item)=>['brevo','smtp2go'].includes(item)),['brevo','smtp2go']);
  assert.ok(calls.some((sql)=>sql.includes('UPDATE sms_deliveries SET provider=$2,provider_reference=$3')));

  for (const kind of ['unknown','permanent','transient']) {
    let fallbackCalls=0;
    const primary={providerName:'brevo',sendEmail:async()=>{throw Object.assign(new Error('safe'),{kind,safeCode:kind});}};
    const fallback={providerName:'smtp2go',getMonthlyCycle:async()=>{fallbackCalls++;return{used:0,limit:1000,start:new Date('2026-12-01Z'),end:new Date('2027-01-01Z')};},sendEmail:async()=>{fallbackCalls++;return{providerReference:'x',status:'sending'};}};
    const other=new DeliveryService(db,{}, {}, {}, [primary,fallback]); other.reserveQuota=async()=>true; other.finalizeQuota=async()=>{};
    await other.processEmail({id,destination:'person@example.com',content:'Hello',subject:'News',attemptCount:1,provider:'brevo'});
    assert.equal(fallbackCalls,0,`${kind} must not route to SMTP2GO`);
  }
});

test('Brevo and SMTP2GO adapters keep credentials in headers and classify errors', async (t) => {
  process.env.DATABASE_URL ??= 'postgresql://example:example@localhost/example'; process.env.INTERNAL_ASSERTION_PUBLIC_KEY ??= 'test';
  process.env.BREVO_API_KEY='brevo-test'; process.env.SMTP2GO_API_KEY='smtp-test'; process.env.EMAIL_FROM_ADDRESS='sender@example.com';
  process.env.EMAIL_FROM_NAME='Tuma';
  const originalFetch=globalThis.fetch; const request={destination:'recipient@example.com',subject:'Update',content:'Body',deliveryId:id};
  await t.test('Brevo accepted response maps message id',async()=>{globalThis.fetch=async(_url,options)=>{assert.equal(options.headers['api-key'],'brevo-test');assert.equal(JSON.parse(options.body).to[0].email,request.destination);return Response.json({messageId:'brevo-id'});};assert.deepEqual(await new BrevoEmailProvider().sendEmail(request),{providerReference:'brevo-id',status:'sending'});});
  await t.test('Brevo quota rejection is explicit, authentication errors are permanent',async()=>{globalThis.fetch=async()=>new Response(JSON.stringify({code:'daily_limit_reached',message:'Daily quota exceeded'}),{status:402});await assert.rejects(new BrevoEmailProvider().sendEmail(request),e=>e.kind==='quota_exhausted');globalThis.fetch=async()=>new Response('{}',{status:401});await assert.rejects(new BrevoEmailProvider().sendEmail(request),e=>e.kind==='permanent');});
  await t.test('SMTP2GO accepted response maps reference; quota response is explicit',async()=>{globalThis.fetch=async(_url,options)=>{assert.equal(options.headers['X-Smtp2go-Api-Key'],'smtp-test');return Response.json({data:{succeeded:1,failed:0,email_id:'smtp-id'}});};assert.equal((await new Smtp2GoEmailProvider().sendEmail(request)).providerReference,'smtp-id');globalThis.fetch=async()=>new Response(JSON.stringify({error_code:'E_QUOTA_EXCEEDED',message:'Monthly sending quota reached'}),{status:400});await assert.rejects(new Smtp2GoEmailProvider().sendEmail(request),e=>e.kind==='quota_exhausted');});
  globalThis.fetch=originalFetch;
});

test('database quota reservations serialize concurrent workers and reset on a new calendar period', async () => {
  const counters=new Map(); let tail=Promise.resolve();
  const db={transaction:async work=>{let release;const prev=tail;tail=new Promise(r=>release=r);await prev;try{return await work({query:async(sql,v)=>{
    const key=`${v?.[0]}|${v?.[1]}|${v?.[2]}`;
    if(sql.startsWith('INSERT INTO delivery_quota_counters')){if(!counters.has(key))counters.set(key,{submitted:v[5],reserved:0,limit:v[4]});return{rows:[],rowCount:1};}
    if(sql.includes('SELECT submitted_count AS submitted')){const c=counters.get(key);return{rows:[c],rowCount:1};}
    if(sql.startsWith('UPDATE delivery_quota_counters SET reserved_count=reserved_count+1')){counters.get(key).reserved++;return{rows:[],rowCount:1};}
    if(sql.startsWith('INSERT INTO delivery_quota_reservations'))return{rows:[],rowCount:1};
    return{rows:[],rowCount:1};}});}finally{release();}}};
  const service=new DeliveryService(db,{}, {}, {}, []); const start=new Date('2026-12-21T00:00:00Z');
  const args=[{kind:'day',start,end:new Date('2026-12-22T00:00:00Z'),limit:1}];
  const results=await Promise.all([service.reserveQuota(id,'brevo',args),service.reserveQuota(id,'brevo',args)]);
  assert.equal(results.filter(Boolean).length,1);
  assert.equal(await service.reserveQuota(id,'brevo',[{...args[0],start:new Date('2026-12-22T00:00:00Z'),end:new Date('2026-12-23T00:00:00Z')}]),true);
});

test('released provider quota reservations can be reserved again without leaking reserved capacity', async () => {
  let state='none';let reserved=0;const db={transaction:async(work)=>work({query:async(sql)=>{
    if(sql.startsWith('INSERT INTO delivery_quota_counters'))return{rows:[],rowCount:1};
    if(sql.includes('SELECT submitted_count AS submitted'))return{rows:[{submitted:0,reserved,limit:2}],rowCount:1};
    if(sql.startsWith('INSERT INTO delivery_quota_reservations')){if(state==='released'){state='reserved';return{rows:[{id}],rowCount:1};}if(state==='none'){state='reserved';return{rows:[{id}],rowCount:1};}return{rows:[],rowCount:0};}
    if(sql.startsWith('UPDATE delivery_quota_counters SET reserved_count=reserved_count+1'))reserved++;
    return{rows:[],rowCount:1};}})};
  const service=new DeliveryService(db,{}, {}, {}, []);const window=[{kind:'day',start:new Date('2026-12-21Z'),end:new Date('2026-12-22Z'),limit:2}];
  assert.equal(await service.reserveQuota(id,'brevo',window),true);state='released';
  assert.equal(await service.reserveQuota(id,'brevo',window),true);assert.equal(reserved,2);
});

test('email status webhooks deduplicate events and keep out-of-order delivery state monotonic', async () => {
  let status='sending';const keys=new Set();const client={query:async(sql,values)=>{
    if(sql.startsWith('SELECT id,status FROM sms_deliveries'))return{rows:[{id,status}],rowCount:1};
    if(sql.startsWith('INSERT INTO sms_delivery_events')){const key=values[2];if(keys.has(key))return{rows:[],rowCount:0};keys.add(key);return{rows:[{id}],rowCount:1};}
    if(sql.startsWith('UPDATE sms_deliveries SET status=$2')){status=values[1];return{rows:[],rowCount:1};}
    return{rows:[],rowCount:1};
  }};
  const service=new DeliveryService({transaction:async(work)=>work(client)}, {}, {}, {}, []);
  assert.deepEqual(await service.acceptEmailStatus('brevo','brevo-ref','delivered','100'),{accepted:true,duplicate:false});
  assert.deepEqual(await service.acceptEmailStatus('brevo','brevo-ref','delivered','100'),{accepted:true,duplicate:true});
  await service.acceptEmailStatus('brevo','brevo-ref','sent','90');
  assert.equal(status,'delivered');
});
