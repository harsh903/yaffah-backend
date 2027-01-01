import assert from 'node:assert/strict';
import { afterEach, beforeEach, test } from 'node:test';
import { loadConfig } from '../src/config.js';
import { KEY, model, say, start, use } from './helpers.js';

let app: Awaited<ReturnType<typeof start>>;
beforeEach(async () => { app = await start(); });
afterEach(() => app.close());
const ask = (body: object) => app.call('POST', '/stylist', body);

test('recommends real pieces and returns the website shape', async () => {
  const seen = model(use(['suggest_pieces', { pieces: [{ id: 'p1', reason: 'The ceremony' }, { id: 'nope', reason: 'x' }] }]), say('The **Horizon Halter Dress** is ₹48,500.'));
  const r = await ask({ q: 'A wedding in Udaipur', history: [{ q: 'hi', reply: 'Hello.' }] });
  assert.equal(r.status, 200);
  assert.deepEqual(r.body, { reply: 'The Horizon Halter Dress is ₹48,500.', picks: [{ id: 'p1', reason: 'The ceremony' }] });
  assert.match(seen[1].body.messages.at(-1).content, /nope is not in the collection/);
  assert.equal(seen[0].body.messages[1].content, 'hi');
  assert.equal(seen[0].body.provider.data_collection, 'deny');
});

test('will not add a sold out size, and asks for one that is free', async () => {
  model(use(['add_to_bag', { id: 'p2', size: 'XS' }]), say('The Palma Jumpsuit is gone in XS. Would you like S, M or L?'));
  const r = await ask({ q: 'Add the Palma Jumpsuit in XS' });
  assert.equal(r.body.actions, undefined);
  assert.deepEqual(r.body.askSize, { id: 'p2', sizes: ['S', 'M', 'L'] });
});

test('adds to the bag and allows the new total to be mentioned', async () => {
  model(use(['add_to_bag', { id: 'p2', size: 'm' }]), say('I have added it. Your bag comes to ₹90,500.'));
  const r = await ask({ q: 'Add the Palma Jumpsuit in M', bag: [{ id: 'p1', size: 'S', qty: 1 }] });
  assert.deepEqual(r.body.actions, [{ type: 'add', id: 'p2', size: 'M' }, { type: 'open', view: 'bag' }]);
  assert.match(r.body.reply, /90,500/);
});

test('an invented price is sent back once, and corrected', async () => {
  const seen = model(use(['suggest_pieces', { pieces: [{ id: 'p1', reason: 'Evening' }] }]), say('It is only ₹12,999.'), say('It is ₹48,500.'));
  const r = await ask({ q: 'Something for dinner' });
  assert.equal(r.body.reply, 'It is ₹48,500.');
  assert.match(seen[2].body.messages.at(-1).content, /not a price in the collection/);
});

test('a price that stays wrong never reaches the customer', async () => {
  model(use(['suggest_pieces', { pieces: [{ id: 'p1', reason: 'Evening' }] }]), say('It is ₹12,999.'), say('Still ₹12,999.'));
  const r = await ask({ q: 'Something for dinner' });
  assert.doesNotMatch(r.body.reply, /12,999/);
  assert.equal(r.body.picks.length, 1);
});

test('a budget the customer gave may be repeated', async () => {
  model(say('Kaftans under ₹45,000 it is.'));
  assert.equal((await ask({ q: 'kaftans under 45k' })).status, 200);
});

test('a false claim of adding is caught', async () => {
  model(say("I've added it to your bag."), say('Which size would you like?'));
  assert.equal((await ask({ q: 'add the Palma' })).body.reply, 'Which size would you like?');
});

test('contact details and card numbers are not sent to the model', async () => {
  const seen = model(say('Please use the tracking page.'));
  await ask({ q: 'order for asha@example.com, +91 98765 43210, card 4111 1111 1111 1111' });
  assert.doesNotMatch(JSON.stringify(seen[0].body.messages), /asha@|98765|4111/);
});

test('help topics give the website links and forms', async () => {
  model(use(['show_help', { topics: ['fitting'] }]), say('Choose a place and time in the form.'));
  const r = await ask({ q: 'book a fitting' });
  assert.deepEqual(r.body.links, [{ href: '/lookbook#fitting', label: 'About fittings' }]);
  assert.deepEqual(r.body.actions, [{ type: 'open', view: 'fitting' }]);
});

test('a model that never stops calling tools is stopped', async () => {
  const seen = model(...Array.from({ length: 20 }, () => use(['show_bag', {}])));
  const r = await ask({ q: 'loop' });
  assert.equal(seen.length, 5);
  assert.equal(seen[4].body.tool_choice, 'none');
  assert.equal(r.status, 200);
});

test('a model failure is a 503, so the website can use its rules', async () => {
  model({ status: 401, json: { error: 'bad key' } });
  const r = await ask({ q: 'hello' });
  assert.equal(r.status, 503);
  assert.doesNotMatch(JSON.stringify(r.body), /bad key/);
});

test('bad requests, missing keys and too many messages are refused', async () => {
  assert.equal((await ask({ q: '' })).status, 400);
  assert.equal((await app.call('POST', '/stylist', { q: 'hi' }, { 'x-yaffah-key': 'wrong' })).status, 401);
  model(...Array.from({ length: 30 }, () => say('Hello.')));
  let last = 0;
  for (let i = 0; i < 16; i++) last = (await ask({ q: 'hi' })).status;
  assert.equal(last, 429);
  const other = await app.call('POST', '/stylist', { q: 'hi' }, { 'x-yaffah-key': KEY, 'x-client-ip': '10.9.9.9' });
  assert.equal(other.status, 200, 'another shopper is not affected');
});

test('the daily limit stops spending', async () => {
  await app.close();
  app = await start({ AI_DAILY_LIMIT: '1' });
  const seen = model(say('Hello.'), say('Hello.'));
  assert.equal((await ask({ q: 'hi' })).status, 200);
  assert.equal((await ask({ q: 'hi' })).status, 503);
  assert.equal(seen.length, 1);
});

const HAIKU = { LLM_BASE_URL: 'https://bedrock-runtime.ap-south-1.amazonaws.com/anthropic', LLM_MODEL: 'in.anthropic.claude-haiku-5-5', LLM_API_KEY: 'ABSKtest' };

test('Claude Haiku on Bedrock: tools, results and corrections in the Messages format', async () => {
  await app.close();
  app = await start(HAIKU);
  const block = (...content: object[]) => ({ json: { content, usage: { input_tokens: 10, output_tokens: 5 } } });
  const text = (t: string) => block({ type: 'text', text: t });
  const seen = model(
    block({ type: 'text', text: 'Let me look.' }, { type: 'tool_use', id: 't1', name: 'suggest_pieces', input: { pieces: [{ id: 'p1', reason: 'The ceremony' }] } }, { type: 'tool_use', id: 't2', name: 'add_to_bag', input: { id: 'p2', size: 'M' } }),
    text('It is ₹1.'), text('The Horizon Halter Dress is ₹48,500.'));
  const r = await ask({ q: 'A wedding', history: [{ q: 'hi', reply: '' }] });
  assert.equal(r.body.reply, 'The Horizon Halter Dress is ₹48,500.');
  assert.equal(r.body.picks[0].id, 'p1');
  assert.equal(r.body.actions[0].type, 'add');
  assert.equal(seen[0].url.href, 'https://bedrock-runtime.ap-south-1.amazonaws.com/anthropic/v1/messages');
  const b = seen[2].body;
  assert.equal(b.temperature, undefined);
  assert.match(b.system[0].text, /YAFFAH Stylist/);
  assert.equal(b.tools[0].input_schema.type, 'object');
  // roles alternate, both tool results sit together, and no text is empty
  assert.deepEqual(b.messages.map((m: any) => m.role), ['user', 'assistant', 'user', 'assistant', 'user', 'assistant', 'user']);
  assert.deepEqual(b.messages[4].content.map((c: any) => [c.type, c.tool_use_id]), [['tool_result', 't1'], ['tool_result', 't2']]);
  assert.ok(b.messages.flatMap((m: any) => m.content).every((c: any) => c.type !== 'text' || c.text));
});

test('mixed up AI settings are explained at start', () => {
  assert.throws(() => loadConfig({ LLM_API_KEY: 'ABSKsecret' }), (e: Error) => /OpenRouter address/.test(e.message) && !/ABSKsecret/.test(e.message));
  assert.throws(() => loadConfig({ ...HAIKU, LLM_API_KEY: 'sk-or-x' }), /OpenRouter key/);
  assert.throws(() => loadConfig({ ...HAIKU, LLM_BASE_URL: 'https://bedrock-mantle.ap-south-1.api.aws/v1' }), /ends in \/anthropic/);
  assert.ok(loadConfig(HAIKU));
});
