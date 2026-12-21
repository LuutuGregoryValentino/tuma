import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { DeliveryModule } from './delivery.module';
import { DeliveryService } from './delivery.service';

async function main() {
  const app = await NestFactory.createApplicationContext(DeliveryModule, { logger: ['error', 'warn'] });
  const delivery = app.get(DeliveryService);
  let stopping = false;
  let lastRecovery = 0;
  process.once('SIGTERM', () => { stopping = true; });
  process.once('SIGINT', () => { stopping = true; });
  while (!stopping) {
    try {
      if (Date.now() - lastRecovery > 30_000) { await delivery.markAbandonedUnknown(); lastRecovery = Date.now(); }
      if (!(await delivery.processOne())) await new Promise((resolve) => setTimeout(resolve, 1_000));
    }
    catch { await new Promise((resolve) => setTimeout(resolve, 2_000)); }
  }
  await app.close();
}
void main();
