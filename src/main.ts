import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import helmet from 'helmet';
import { AppModule } from './app.module.js';
import { loadConfig } from './config.js';

try {
  const config = loadConfig();
  const app = await NestFactory.create<NestExpressApplication>(AppModule.with(config));
  app.use(helmet());
  app.useBodyParser('json', { limit: '64kb' });
  app.enableShutdownHooks();
  await app.listen(config.PORT);
  const log = new Logger('YAFFAH');
  log.log(`Ready on port ${config.PORT}`);
  log.log(`AI Stylist: ${config.LLM_API_KEY ? `${config.LLM_MODEL} at ${new URL(config.LLM_BASE_URL).hostname}` : 'off, no LLM_API_KEY'}`);
  log.log(`Shopify: ${config.SHOPIFY_STORE ?? 'not connected, using the placeholder catalogue'}`);
  log.log(`Order tracking: ${config.SHOPIFY_CLIENT_ID ? 'on' : 'off'}`);
  if (!config.BACKEND_KEY) log.warn('BACKEND_KEY is empty, so anyone who can reach this port can use it. Fine on your own computer only.');
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
