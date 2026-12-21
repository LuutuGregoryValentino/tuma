import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveCorsOrigins } from '../dist/common/cors.js';

test('allows the LAN frontend origin only outside production and deduplicates configured origins', () => {
  assert.deepEqual(
    resolveCorsOrigins('http://localhost:3000,http://localhost:3000', 'development'),
    ['http://localhost:3000', 'http://192.168.1.11:3001'],
  );
  assert.deepEqual(
    resolveCorsOrigins('https://app.example.test', 'production'),
    ['https://app.example.test'],
  );
});

test('rejects wildcard and non-origin CORS values when credentials are enabled', () => {
  assert.throws(() => resolveCorsOrigins('*', 'production'), /CORS/);
  assert.throws(() => resolveCorsOrigins('https://app.example.test/path', 'production'), /explicit HTTP/);
});
