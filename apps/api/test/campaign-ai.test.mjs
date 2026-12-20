import test from 'node:test';
import assert from 'node:assert/strict';
import { BadGatewayException, HttpException, NotFoundException, ServiceUnavailableException } from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { AuthenticationGuard } from '../dist/auth/authentication.guard.js';
import { CampaignAiController } from '../dist/campaigns/campaign-ai.controller.js';
import { CampaignAiService } from '../dist/campaigns/campaign-ai.service.js';
import { CampaignAiProviderError, GeminiCampaignMessageProvider } from '../dist/campaigns/campaign-ai.provider.js';

const campaignId = '00000000-0000-4000-8000-000000000031';
const ownerA = 'user-a';
const ownerB = 'user-b';
const message = (channel, content, subject) => ({ channel, content, ...(subject ? { subject } : {}) });
const request = (overrides = {}) => ({
  action: 'generate', brief: 'Announce the spring opening on 3 April.', channels: ['sms', 'email'],
  ...overrides,
});

class FakeProvider {
  constructor(result) { this.result = result; this.calls = []; }
  async compose(prompt) {
    this.calls.push(prompt);
    if (this.result instanceof Error) throw this.result;
    return this.result;
  }
}

function createService(result, ownedIds = [campaignId]) {
  const provider = new FakeProvider(result);
  const ownershipChecks = [];
  const campaigns = {
    async assertOwned(owner, id) {
      ownershipChecks.push({ owner, id });
      if (owner !== ownerA || !ownedIds.includes(id)) throw new NotFoundException('Campaign not found.');
    },
  };
  return { service: new CampaignAiService(provider, campaigns), provider, ownershipChecks };
}

test('generates one validated message per selected channel and forwards saved channel guidance', async () => {
  const { service, provider } = createService({ messages: [message('sms', 'Spring opens 3 April.'), message('email', 'Spring opening', 'Join us on 3 April')] });
  const result = await service.compose(ownerA, request({ campaignId, channelInstructions: { sms: 'Keep it warm.', email: 'Use a clear call to action.' } }));
  assert.deepEqual(result.messages.map(({ channel }) => channel), ['sms', 'email']);
  assert.deepEqual(provider.calls[0].channels, ['sms', 'email']);
  assert.equal(provider.calls[0].brief, 'Announce the spring opening on 3 April.');
  assert.deepEqual(provider.calls[0].channelInstructions, { sms: 'Keep it warm.', email: 'Use a clear call to action.' });
});

test('regenerates only the requested channel with the saved brief and channel instructions', async () => {
  const { service, provider } = createService({ messages: [message('whatsapp', 'Hello! Spring opens on 3 April.') ] });
  const result = await service.compose(ownerA, request({
    action: 'regenerate', channels: ['sms', 'whatsapp', 'email'], channel: 'whatsapp',
    instruction: 'Make it friendlier and add a clear call to action.',
    currentMessage: { content: 'Old WhatsApp message' },
  }));
  assert.deepEqual(result.messages.map(({ channel }) => channel), ['whatsapp']);
  assert.deepEqual(provider.calls[0].channels, ['whatsapp']);
  assert.equal(provider.calls[0].currentMessage.content, 'Old WhatsApp message');
  assert.match(provider.calls[0].instruction, /friendlier/);
});

test('enhancement returns a proposed replacement without mutating or returning other channel messages', async () => {
  const currentMessages = { sms: message('sms', 'Hello'), email: message('email', 'Old body', 'Old subject') };
  const { service } = createService({ messages: [message('email', 'A polished body', 'A clearer subject')] });
  const result = await service.compose(ownerA, request({
    action: 'enhance', channels: ['sms', 'email'], channel: 'email',
    currentMessage: currentMessages.email,
  }));
  assert.deepEqual(result.messages, [message('email', 'A polished body', 'A clearer subject')]);
  assert.deepEqual(currentMessages.sms, message('sms', 'Hello'));
  assert.deepEqual(currentMessages.email, message('email', 'Old body', 'Old subject'));
});

test('rejects incomplete, duplicate, unexpected, and malformed provider messages', async (t) => {
  const cases = [
    { messages: [message('sms', 'Only one')] },
    { messages: [message('sms', 'One'), message('sms', 'Duplicate')] },
    { messages: [message('sms', 'One'), message('whatsapp', 'Unexpected')] },
    { messages: [message('sms', '') , message('email', 'Body', 'Subject')] },
    { messages: [message('sms', 'One'), message('email', 'Body', '')] },
    { messages: [message('sms', 'x'.repeat(501)), message('email', 'Body', 'Subject')] },
    { messages: 'not an array' },
  ];
  for (const [index, result] of cases.entries()) await t.test(`invalid response ${index + 1}`, async () => {
    const { service } = createService(result);
    await assert.rejects(service.compose(ownerA, request()), BadGatewayException);
  });
});

test('maps provider rate limits, timeouts, and outages to safe errors', async (t) => {
  const cases = [
    ['rate_limited', (error) => error instanceof HttpException && error.getStatus() === 429],
    ['timeout', ServiceUnavailableException],
    ['unavailable', ServiceUnavailableException],
    ['not_configured', ServiceUnavailableException],
    ['invalid_response', BadGatewayException],
  ];
  for (const [reason, Exception] of cases) await t.test(reason, async () => {
    const { service } = createService(new CampaignAiProviderError(reason));
    await assert.rejects(service.compose(ownerA, request()), Exception);
  });
});

test('requires authentication and checks campaign ownership before provider use', async () => {
  const guards = Reflect.getMetadata(GUARDS_METADATA, CampaignAiController) ?? [];
  assert.ok(guards.includes(AuthenticationGuard));
  const { service, provider, ownershipChecks } = createService({ messages: [message('sms', 'Hi'), message('email', 'News', 'Hello')] });
  await assert.rejects(service.compose(ownerB, request({ campaignId })), NotFoundException);
  assert.deepEqual(ownershipChecks, [{ owner: ownerB, id: campaignId }]);
  assert.equal(provider.calls.length, 0);
});

test('Gemini adapter keeps its key in a header and validates API transport failures', async (t) => {
  const originalFetch = global.fetch;
  const provider = new GeminiCampaignMessageProvider(() => ({ GEMINI_API_KEY: 'server-only-test-key', GEMINI_MODEL: 'gemini-3.5-flash-lite' }));
  await t.test('sends the key only in the server request header and parses structured response', async () => {
    global.fetch = async (url, init) => {
      assert.equal(String(url).includes('server-only-test-key'), false);
      assert.equal(new Headers(init.headers).get('x-goog-api-key'), 'server-only-test-key');
      assert.equal(new Headers(init.headers).has('authorization'), false);
      const body = JSON.parse(init.body);
      assert.equal(body.generationConfig.maxOutputTokens, 1200);
      return Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify({ messages: [message('sms', 'Hello'), message('email', 'News', 'Update')] }) }] } }] });
    };
    const result = await provider.compose({ action: 'generate', brief: 'Hello', channels: ['sms', 'email'] });
    assert.deepEqual(result.messages.map(({ channel }) => channel), ['sms', 'email']);
  });
  await t.test('maps HTTP 429 to rate limited and malformed provider JSON to invalid response', async () => {
    global.fetch = async () => new Response('{}', { status: 429 });
    await assert.rejects(provider.compose({ action: 'generate', brief: 'x', channels: ['sms'] }), (error) => error.reason === 'rate_limited');
    global.fetch = async () => Response.json({ candidates: [{ content: { parts: [{ text: 'not JSON' }] } }] });
    await assert.rejects(provider.compose({ action: 'generate', brief: 'x', channels: ['sms'] }), (error) => error.reason === 'invalid_response');
  });
  await t.test('maps fetch timeout and network errors without exposing provider details', async () => {
    global.fetch = async () => { throw Object.assign(new Error('private transport detail'), { name: 'TimeoutError' }); };
    await assert.rejects(provider.compose({ action: 'generate', brief: 'x', channels: ['sms'] }), (error) => error.reason === 'timeout');
    global.fetch = async () => { throw new Error('private transport detail'); };
    await assert.rejects(provider.compose({ action: 'generate', brief: 'x', channels: ['sms'] }), (error) => error.reason === 'unavailable' && error.message === 'unavailable');
  });
  global.fetch = originalFetch;
});
