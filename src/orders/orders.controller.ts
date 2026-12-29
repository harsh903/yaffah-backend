import { Body, Controller, HttpCode, Inject, NotFoundException, NotImplementedException, Post } from '@nestjs/common';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import { ZodPipe } from '../common/access.js';
import { ORDER } from '../shopify/queries.js';
import { ShopifyClient } from '../shopify/shopify.client.js';

const Track = z.object({
  number: z.string().trim().transform(s => s.replace(/^#/, '').toUpperCase()).pipe(z.string().regex(/^[A-Z0-9-]{1,24}$/)),
  email: z.string().trim().toLowerCase().max(254).pipe(z.email()),
});
type Orders = { orders: { nodes: {
  name: string; email: string | null; processedAt: string; cancelledAt: string | null; displayFulfillmentStatus: string;
  currentTotalPriceSet: { shopMoney: { amount: string; currencyCode: string } };
  lineItems: { nodes: { title: string; variantTitle: string | null; quantity: number }[] };
  fulfillments: { displayStatus: string | null; trackingInfo: { company: string | null; number: string | null; url: string | null }[] }[];
}[] } };

const plain = (s: string) => s.charAt(0) + s.slice(1).toLowerCase().replaceAll('_', ' ');

/** Order lookup by number AND the email it was placed with. Returns no address, phone or payment details. */
@Controller('orders')
export class OrdersController {
  constructor(@Inject(ShopifyClient) private readonly shopify: ShopifyClient) {}

  @Post('track')
  @HttpCode(200)
  @Throttle({ minute: { limit: 5, ttl: 60_000 }, day: { limit: 30, ttl: 86_400_000 } })
  async track(@Body(new ZodPipe(Track)) { number, email }: z.infer<typeof Track>) {
    if (!this.shopify.adminOn) throw new NotImplementedException('Order tracking is not connected.');
    const d = await this.shopify.adminQuery<Orders>(ORDER, { query: `name:"${number}"` });
    const o = d.orders.nodes.find(x => x.name.replace(/^#/, '').toUpperCase() === number && x.email?.toLowerCase() === email);
    // the same answer for a wrong number and a wrong email, so orders cannot be guessed
    if (!o) throw new NotFoundException('We could not find an order with those details.');
    const delivery = o.fulfillments.map(f => f.displayStatus).filter(s => !!s).at(-1);
    return {
      number: o.name, at: o.processedAt,
      status: o.cancelledAt ? 'Cancelled' : plain(delivery ?? o.displayFulfillmentStatus),
      total: Number(o.currentTotalPriceSet.shopMoney.amount), currency: o.currentTotalPriceSet.shopMoney.currencyCode,
      items: o.lineItems.nodes.map(l => ({ name: l.title, size: l.variantTitle, qty: l.quantity })),
      tracking: o.fulfillments.flatMap(f => f.trackingInfo).map(t => ({ ...t, url: t.url && /^https?:\/\//i.test(t.url) ? t.url : null })),
    };
  }
}
