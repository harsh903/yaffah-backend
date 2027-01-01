import { z } from 'zod';

const blank = (v: unknown) => (typeof v === 'string' && !v.trim() ? undefined : typeof v === 'string' ? v.trim() : v);
const opt = z.preprocess(blank, z.string().optional());

const Env = z.object({
  NODE_ENV: opt,
  PORT: z.preprocess(blank, z.coerce.number().int().default(4000)),
  BACKEND_KEY: opt,
  LLM_BASE_URL: z.preprocess(blank, z.url().default('https://openrouter.ai/api/v1')),
  LLM_MODEL: z.preprocess(blank, z.string().default('qwen/qwen3-next-80b-a3b-instruct')),
  LLM_API_KEY: opt,
  AI_DAILY_LIMIT: z.preprocess(blank, z.coerce.number().int().positive().default(1000)),
  SHOPIFY_STORE: z.preprocess(
    v => (typeof v === 'string' ? blank(v.replace(/^https?:\/\//, '').replace(/\/.*$/, '')) : v),
    z.string().regex(/^[a-z0-9-]+\.myshopify\.com$/i, 'use the yourstore.myshopify.com address').optional(),
  ),
  SHOPIFY_STOREFRONT_TOKEN: opt,
  SHOPIFY_API_VERSION: z.preprocess(blank, z.string().regex(/^\d{4}-\d{2}$/).default('2026-10')),
  SHOPIFY_COUNTRY: z.preprocess(blank, z.string().regex(/^[A-Z]{2}$/).default('IN')),
  SHOPIFY_CLIENT_ID: opt,
  SHOPIFY_CLIENT_SECRET: opt,
}).superRefine((e, ctx) => {
  const need = (ok: unknown, path: string, message: string) => { if (!ok) ctx.addIssue({ code: 'custom', path: [path], message }); };
  if (e.NODE_ENV === 'production') need((e.BACKEND_KEY?.length ?? 0) >= 32, 'BACKEND_KEY', 'needs at least 32 characters in production');
  // the three LLM_ settings belong together; catch the usual mix-ups before the first customer does
  const router = e.LLM_BASE_URL.includes('openrouter.ai'), claude = /(^|\.)anthropic\.claude/.test(e.LLM_MODEL);
  need(!(router && /^(ABSK|bedrock-api-key-)/.test(e.LLM_API_KEY ?? '')), 'LLM_BASE_URL', 'this is the OpenRouter address, but LLM_API_KEY is an Amazon Bedrock key. Copy all three LLM_ lines for Bedrock from .env.example');
  need(!(!router && e.LLM_API_KEY?.startsWith('sk-or-')), 'LLM_API_KEY', 'this is an OpenRouter key, but LLM_BASE_URL is not OpenRouter');
  need(claude === /\/anthropic\/?$/.test(e.LLM_BASE_URL), 'LLM_BASE_URL', 'Claude models on Bedrock need the address that ends in /anthropic, and other models need the other one. See .env.example');
  need(!e.SHOPIFY_STOREFRONT_TOKEN === !e.SHOPIFY_STORE, 'SHOPIFY_STORE', 'set SHOPIFY_STORE and SHOPIFY_STOREFRONT_TOKEN together');
  need(!e.SHOPIFY_CLIENT_ID === !e.SHOPIFY_CLIENT_SECRET, 'SHOPIFY_CLIENT_ID', 'set SHOPIFY_CLIENT_ID and SHOPIFY_CLIENT_SECRET together');
  need(!e.SHOPIFY_CLIENT_ID || e.SHOPIFY_STORE, 'SHOPIFY_STORE', 'needed for order tracking');
});

export type Config = z.infer<typeof Env>;
export const CONFIG = Symbol('CONFIG');

export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  const r = Env.safeParse(env);
  if (r.success) return r.data;
  // names and reasons only, so a secret never reaches the logs
  throw new Error('Check your settings:\n' + r.error.issues.map(i => `  ${i.path.join('.')}: ${i.message}`).join('\n'));
}
