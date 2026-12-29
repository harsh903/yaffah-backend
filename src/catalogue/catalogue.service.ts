import { Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { CONFIG, type Config } from '../config.js';
import { PRODUCTS } from '../shopify/queries.js';
import { ShopifyClient } from '../shopify/shopify.client.js';
import placeholder from './placeholder.json' with { type: 'json' };
import type { Catalogue, Product } from './types.js';

const FRESH_MS = 60_000;

type Node = {
  id: string; handle: string; title: string; description: string; productType: string; tags: string[];
  images: { nodes: { url: string }[] };
  metafields: ({ key: string; value: string } | null)[];
  variants: { nodes: { id: string; availableForSale: boolean; price: { amount: string; currencyCode: string }; selectedOptions: { name: string; value: string }[] }[] };
};
type Page = { products: { pageInfo: { hasNextPage: boolean; endCursor: string | null }; nodes: Node[] } };

const samples = new Map<string, Product>((placeholder.products as Product[]).map(p => [p.id, p]));
export const categories = placeholder.categories;
export const sizeChart = placeholder.sizeChart;

/** "Kaftans", "kaftan" and a tag of "kaftans" all land in the kaftans category. */
function categoryOf(n: Node) {
  const words = [n.productType, ...n.tags].map(s => s.trim().toLowerCase());
  const hit = categories.find(c => words.some(w => w === c.id || w === c.name.toLowerCase() || w + 's' === c.id));
  return hit?.id;
}

export function toProduct(n: Node): Product | string {
  const category = categoryOf(n);
  if (!category) return `product type "${n.productType}" is not one of: ${categories.map(c => c.id).join(', ')}`;
  if (!n.variants.nodes.length) return 'it has no variants';
  const odd = n.variants.nodes.find(v => v.price.currencyCode !== 'INR');
  if (odd) return `its price is in ${odd.price.currencyCode}, and the website shows rupees`;

  // one entry per size; a size is free when any variant of it can be bought
  const variants: Record<string, string> = {}, free = new Set<string>(), sizes: string[] = [];
  for (const v of n.variants.nodes) {
    const size = v.selectedOptions.find(o => o.name.toLowerCase() === 'size')?.value ?? 'One size';
    if (!sizes.includes(size)) sizes.push(size);
    if (!variants[size] || (v.availableForSale && !free.has(size))) variants[size] = v.id;
    if (v.availableForSale) free.add(size);
  }
  const meta = Object.fromEntries(n.metafields.flatMap(m => (m ? [[m.key, m.value]] : [])));
  const sample = samples.get(n.handle);
  const imgs = n.images.nodes.map(i => i.url);
  const image = imgs[0] ?? sample?.image ?? 'fish';
  return {
    id: n.handle, name: n.title, description: n.description, category,
    price: Math.min(...n.variants.nodes.map(v => Number(v.price.amount))),
    image, gallery: imgs.length ? [imgs[1] ?? image, imgs[2] ?? imgs[1] ?? image] : sample?.gallery ?? [image, image],
    sizes, soldOutSizes: sizes.filter(s => !free.has(s)),
    fabric: meta.fabric ?? '', colour: meta.colour ?? '', fit: meta.fit ?? '', variants,
  };
}

@Injectable()
export class CatalogueService {
  private readonly log = new Logger('Catalogue');
  private cache?: { at: number; value: Catalogue };
  private loading?: Promise<Catalogue>;
  constructor(@Inject(CONFIG) private readonly config: Config, @Inject(ShopifyClient) private readonly shopify: ShopifyClient) {}

  async get(): Promise<Catalogue> {
    if (!this.shopify.storefrontOn) return { source: 'placeholder', products: placeholder.products as Product[] };
    if (this.cache && Date.now() - this.cache.at < FRESH_MS) return this.cache.value;
    this.loading ??= this.load().finally(() => { this.loading = undefined; });
    try { return await this.loading; } catch {
      // a short Shopify outage shows the last known products; the cart still checks real stock
      if (this.cache) return this.cache.value;
      throw new ServiceUnavailableException('The collection could not be loaded from Shopify.');
    }
  }

  /** Forget the cached stock, for when Shopify says a piece has just sold out. */
  expire() { if (this.cache) this.cache.at = 0; }

  private async load(): Promise<Catalogue> {
    const products: Product[] = [];
    let after: string | null = null;
    do {
      const d: Page = await this.shopify.storefront<Page>(PRODUCTS, { after, country: this.config.SHOPIFY_COUNTRY });
      for (const n of d.products.nodes) {
        const p = toProduct(n);
        if (typeof p === 'string') this.log.warn(`"${n.title}" is hidden from the website: ${p}`);
        else products.push(p);
      }
      after = d.products.pageInfo.hasNextPage ? d.products.pageInfo.endCursor : null;
    } while (after);
    const value: Catalogue = { source: 'shopify', products };
    this.cache = { at: Date.now(), value };
    return value;
  }
}
