import { Module, type DynamicModule } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { CatalogueController } from './catalogue/catalogue.controller.js';
import { CatalogueService } from './catalogue/catalogue.service.js';
import { CheckoutController } from './checkout/checkout.controller.js';
import { ClientThrottlerGuard, KeyGuard } from './common/access.js';
import { CONFIG, type Config } from './config.js';
import { OrdersController } from './orders/orders.controller.js';
import { ShopifyClient } from './shopify/shopify.client.js';
import { LlmClient } from './stylist/llm.client.js';
import { StylistController } from './stylist/stylist.controller.js';
import { StylistService } from './stylist/stylist.service.js';

@Module({})
export class AppModule {
  static with(config: Config): DynamicModule {
    return {
      module: AppModule,
      // per shopper, per route. Counts are kept in memory: use a shared store if you run more than one copy.
      imports: [ThrottlerModule.forRoot([{ name: 'minute', ttl: 60_000, limit: 15 }, { name: 'day', ttl: 86_400_000, limit: 300 }])],
      controllers: [CatalogueController, CheckoutController, OrdersController, StylistController],
      providers: [
        { provide: CONFIG, useValue: config },
        ShopifyClient, CatalogueService, LlmClient, StylistService,
        // order matters: the key is checked before the shopper's address is believed
        { provide: APP_GUARD, useClass: KeyGuard },
        { provide: APP_GUARD, useClass: ClientThrottlerGuard },
      ],
    };
  }
}
