import { Inject, Injectable, Logger } from '@nestjs/common';
import { CONFIG, type Config } from '../config.js';

type Gql<T> = { data?: T; errors?: { message: string }[] };

@Injectable()
export class ShopifyClient {
  private readonly log = new Logger('Shopify');
  private admin?: { token: string; until: number };
  constructor(@Inject(CONFIG) private readonly config: Config) {}

  get storefrontOn() { return !!this.config.SHOPIFY_STOREFRONT_TOKEN; }
  get adminOn() { return !!this.config.SHOPIFY_CLIENT_ID; }

  /** Pass the shopper's IP for anything a shopper triggers, so Shopify can tell shoppers apart. */
  storefront<T>(query: string, variables: Record<string, unknown>, buyerIp?: string) {
    return this.post<T>(`/api/${this.config.SHOPIFY_API_VERSION}/graphql.json`, query, variables, {
      'Shopify-Storefront-Private-Token': this.config.SHOPIFY_STOREFRONT_TOKEN!,
      ...(buyerIp ? { 'Shopify-Storefront-Buyer-IP': buyerIp } : {}),
    });
  }

  async adminQuery<T>(query: string, variables: Record<string, unknown>) {
    return this.post<T>(`/admin/api/${this.config.SHOPIFY_API_VERSION}/graphql.json`, query, variables, { 'X-Shopify-Access-Token': await this.adminToken() });
  }

  private async post<T>(path: string, query: string, variables: Record<string, unknown>, headers: Record<string, string>): Promise<T> {
    const r = await fetch(this.url(path), {
      method: 'POST', headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify({ query, variables }), signal: AbortSignal.timeout(10_000),
    });
    if (!r.ok) { this.log.error(`${path} returned ${r.status}`); throw new Error(`Shopify returned ${r.status}`); }
    const j = (await r.json()) as Gql<T>;
    if (j.errors?.length || !j.data) {
      this.log.error(`${path}: ${j.errors?.map(e => e.message).join('; ') ?? 'no data'}`);
      throw new Error('Shopify query failed');
    }
    return j.data;
  }

  /** Dev Dashboard apps get a short-lived token from their client ID and secret. */
  private async adminToken() {
    if (this.admin && Date.now() < this.admin.until) return this.admin.token;
    const r = await fetch(this.url('/admin/oauth/access_token'), {
      method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' }, signal: AbortSignal.timeout(10_000),
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: this.config.SHOPIFY_CLIENT_ID!, client_secret: this.config.SHOPIFY_CLIENT_SECRET! }),
    });
    if (!r.ok) {
      this.log.error(`Admin token refused (${r.status}). The app and the store must be in the same Shopify organisation, and the app must be installed.`);
      throw new Error('Shopify admin token refused');
    }
    const j = (await r.json()) as { access_token: string; expires_in?: number };
    this.admin = { token: j.access_token, until: Date.now() + ((j.expires_in ?? 3600) - 60) * 1000 };
    return this.admin.token;
  }

  /** Overridden in tests. */
  protected url(path: string) { return `https://${this.config.SHOPIFY_STORE}${path}`; }
}
