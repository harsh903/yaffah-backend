import 'reflect-metadata';
import type { AddressInfo } from 'node:net';
import { NestFactory } from '@nestjs/core';
import type { INestApplication } from '@nestjs/common';
import { AppModule } from '../src/app.module.js';
import { loadConfig } from '../src/config.js';

const real = globalThis.fetch;
type Handler = (url: URL, body: any, headers: Headers) => { status?: number; json: unknown };

/** Stands in for the AI service and Shopify. Anything else is a real request to the app under test. */
export function outside(h: Handler) {
  globalThis.fetch = (async (input: any, init: any) => {
    const url = new URL(String(input));
    if (url.hostname === '127.0.0.1') return real(input, init);
    const raw = init?.body;
    const r = h(url, typeof raw === 'string' ? JSON.parse(raw) : raw, new Headers(init?.headers));
    return new Response(JSON.stringify(r.json), { status: r.status ?? 200, headers: { 'content-type': 'application/json' } });
  }) as typeof fetch;
}

export const KEY = 'k'.repeat(40);
let ip = 0;
export async function start(env: Record<string, string> = {}) {
  const app: INestApplication = await NestFactory.create(AppModule.with(loadConfig({ BACKEND_KEY: KEY, LLM_API_KEY: 'test', ...env })), { logger: false });
  await app.listen(0, '127.0.0.1');
  const base = `http://127.0.0.1:${(app.getHttpServer().address() as AddressInfo).port}`;
  const client = `10.0.0.${++ip}`;
  const call = async (method: string, path: string, body?: unknown, headers: Record<string, string> = {}) => {
    const r = await real(base + path, { method, body: body === undefined ? undefined : JSON.stringify(body), headers: { 'content-type': 'application/json', 'x-yaffah-key': KEY, 'x-client-ip': client, ...headers } });
    return { status: r.status, body: (await r.json()) as any };
  };
  return { call, close: () => app.close() };
}

export const say = (content: string) => ({ json: { choices: [{ message: { content } }], usage: { prompt_tokens: 100, completion_tokens: 10 } } });
export const use = (...calls: [string, unknown][]) => ({ json: { choices: [{ message: { content: null, tool_calls: calls.map(([name, a], i) => ({ id: `c${i}`, type: 'function', function: { name, arguments: JSON.stringify(a) } })) } }] } });
/** Answers in turn and records every request. */
export function model(...answers: { status?: number; json: unknown }[]) {
  const seen: { body: any; url: URL }[] = [];
  outside((url, body) => { seen.push({ body, url }); return answers[seen.length - 1] ?? { status: 500, json: { error: 'no more answers' } }; });
  return seen;
}
