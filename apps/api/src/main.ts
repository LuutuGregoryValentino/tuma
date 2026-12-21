import 'reflect-metadata';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { AppModule } from './app.module';
import { getApiEnv } from './common/env';
import { resolveCorsOrigins } from './common/cors';

async function bootstrap() {
  const env = getApiEnv();
  const app = await NestFactory.create(AppModule, { rawBody: true });
  app.setGlobalPrefix('api/v1');
  const allowedOrigins = resolveCorsOrigins(env.CORS_ORIGIN, process.env.NODE_ENV);
  app.enableCors({
    origin: allowedOrigins,
    credentials: true,
  });
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true, forbidNonWhitelisted: true }));
  await app.listen(env.PORT);
}
bootstrap();
