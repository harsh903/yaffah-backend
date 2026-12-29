import { Body, ConflictException, Controller, HttpCode, Inject, NotImplementedException, Post, Req } from '@nestjs/common';
import type { Request } from 'express';
import { z } from 'zod';
import { CatalogueService } from '../catalogue/catalogue.service.js';
import { isOut } from '../catalogue/types.js';
import { ZodPipe, clientIp } from '../common/access.js';
import { CONFIG, type Config } from '../config.js';
import { CART_CREATE, CART_EXISTS } from '../shopify/queries.js';
import { ShopifyClient } from '../shopify/shopify.client.js';

const Checkout = z.object({
  lines: z.array(z.object({ id: z.string().max(200), size: z.string().max(60), qty: z.number().int().min(1).max(99) })).min(1).max(50),
  giftNote: z.string().trim().max(240).optional(),
});
const Status = z.object({ cartId: z.string().startsWith('gid://shopify/Cart/').max(300) });

type Created = { cartCreate: {
  cart: { id: string; checkoutUrl: string; lines: { nodes: { quantity: number; merchandise: { id: string } }[] } } | null;
  userErrors: { message: string }[]; warnings: { code: string; message: string }[];
} };

const GONE = 'A piece in your bag is no longer available in that size or quantity. Please check your bag.';

/** The bag lives in the shopper's browser. At checkout it becomes a Shopify cart, and
    Shopify's own page takes the address, delivery and payment. Prices from the browser are never used. */
@Controller('checkout')
export class CheckoutController {
  constructor(
    @Inject(CONFIG) private readonly config: Config,
    @Inject(ShopifyClient) private readonly shopify: ShopifyClient,
    @Inject(CatalogueService) private readonly catalogue: CatalogueService,
  ) {}

  @Post()
  @HttpCode(200)
  async create(@Body(new ZodPipe(Checkout)) body: z.infer<typeof Checkout>, @Req() req: Request) {
    if (!this.shopify.storefrontOn) throw new NotImplementedException('Shopify is not connected.');
    const { products } = await this.catalogue.get();
    const want = new Map<string, number>();
    for (const l of body.lines) {
      const p = products.find(x => x.id === l.id), variant = p?.variants?.[l.size];
      if (!p || !variant || isOut(p, l.size)) throw new ConflictException(GONE);
      want.set(variant, (want.get(variant) ?? 0) + l.qty);
    }
    const d = await this.shopify.storefront<Created>(CART_CREATE, {
      country: this.config.SHOPIFY_COUNTRY,
      input: {
        lines: [...want].map(([merchandiseId, quantity]) => ({ merchandiseId, quantity })),
        buyerIdentity: { countryCode: this.config.SHOPIFY_COUNTRY },
        ...(body.giftNote ? { note: `Gift note: ${body.giftNote}` } : {}),
      },
    }, clientIp(req));
    const { cart, userErrors } = d.cartCreate;
    // Shopify quietly lowers a quantity it cannot supply, so compare what it kept
    const kept = new Map<string, number>();
    cart?.lines.nodes.forEach(n => kept.set(n.merchandise.id, (kept.get(n.merchandise.id) ?? 0) + n.quantity));
    if (!cart || userErrors.length || [...want].some(([id, n]) => kept.get(id) !== n)) {
      this.catalogue.expire();
      throw new ConflictException(GONE);
    }
    return { url: cart.checkoutUrl, cartId: cart.id };
  }

  /** Shopify removes a cart once it is paid for, which tells the website to empty the bag. */
  @Post('status')
  @HttpCode(200)
  async status(@Body(new ZodPipe(Status)) body: z.infer<typeof Status>, @Req() req: Request) {
    if (!this.shopify.storefrontOn) return { open: false };
    const d = await this.shopify.storefront<{ cart: { id: string } | null }>(CART_EXISTS, { id: body.cartId }, clientIp(req));
    return { open: !!d.cart };
  }
}
