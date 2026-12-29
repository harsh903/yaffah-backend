import { Inject, Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { CatalogueService } from '../catalogue/catalogue.service.js';
import type { Product } from '../catalogue/types.js';
import { CONFIG, type Config } from '../config.js';
import { LlmClient, type Message } from './llm.client.js';
import { redact, shortlist, systemPrompt, userMessage } from './prompt.js';
import { TOOLS, Turn } from './turn.js';
import type { AskInput, Reply } from './types.js';

const MAX_STEPS = 5;
const DEADLINE_MS = 40_000;

/** The website prints replies as plain text. */
export const clean = (s: string) => s
  .replace(/<think>[\s\S]*?(<\/think>|$)/g, '').replace(/[*_`#]+/g, '').replace(/^\s*[-•]\s+/gm, '')
  .replace(/\s*\n+\s*/g, ' ').trim();

const AMOUNT = /(?:₹|\brs\.?|\binr)\s*(\d[\d,]*(?:\.\d+)?)\s*(k\b|lakhs?\b)?/gi;
const amountsIn = (s: string) => [...s.matchAll(AMOUNT)].map(m => Number(m[1].replace(/,/g, '')) * (m[2] ? (/^k/i.test(m[2]) ? 1e3 : 1e5) : 1));
/** Budgets come as "under 45,000" or "45k" too, so any number of a customer's is fair to repeat. */
const customerNumbers = (s: string) => [...s.matchAll(/(\d[\d,]*(?:\.\d+)?)\s*(k\b|lakhs?\b)?/gi)].map(m => Number(m[1].replace(/,/g, '')) * (m[2] ? (/^k/i.test(m[2]) ? 1e3 : 1e5) : 1));
const CLAIMS_ADD = /\b(i(?:'ve|’ve| have)? (?:just )?added|(?:has|have) been added|(?:is|are) now in your bag)\b/i;

/** What is wrong with a reply, in words the model can act on. */
export function problem(reply: string, turn: Turn, input: AskInput): string | undefined {
  const allowed = turn.amounts();
  for (const t of [input.q, ...input.history.map(h => h.q)]) customerNumbers(t).forEach(n => allowed.add(n));
  const wrong = amountsIn(reply).filter(n => !allowed.has(n));
  if (wrong.length) return `The amount ${wrong.map(n => '₹' + n.toLocaleString('en-IN')).join(', ')} is not a price in the collection or the bag total. Use exact prices or leave them out.`;
  if (CLAIMS_ADD.test(reply) && !turn.added) return 'You said something was added to the bag, but add_to_bag did not add anything.';
}

@Injectable()
export class StylistService {
  private readonly log = new Logger('Stylist');
  private day = ''; private used = 0;
  constructor(
    @Inject(CONFIG) private readonly config: Config,
    @Inject(LlmClient) private readonly llm: LlmClient,
    @Inject(CatalogueService) private readonly catalogue: CatalogueService,
  ) {}

  /** Any failure is a 503: the website then answers with its own rules. */
  async ask(input: AskInput): Promise<Reply> {
    if (!this.llm.on) throw new ServiceUnavailableException('No AI key is set.');
    this.spend();
    const started = Date.now();
    const { products } = await this.catalogue.get();
    try {
      const turn = new Turn(products, input.bag);
      const r = await this.run(turn, products, input, AbortSignal.timeout(DEADLINE_MS));
      // numbers only: what customers write is never logged
      this.log.log(`answered in ${Date.now() - started}ms, ${r.calls} model calls, ${r.tokensIn} tokens in, ${r.tokensOut} out`);
      return turn.finish(r.reply);
    } catch (e) {
      this.log.error(`could not answer: ${(e as Error).message}`);
      throw new ServiceUnavailableException('The Stylist could not answer.');
    }
  }

  private async run(turn: Turn, products: Product[], input: AskInput, signal: AbortSignal) {
    const messages: Message[] = [
      { role: 'system', content: systemPrompt(shortlist(products, input)) },
      ...input.history.flatMap((h): Message[] => [{ role: 'user', content: redact(h.q) }, { role: 'assistant', content: h.reply }]),
      { role: 'user', content: userMessage(input, products, turn) },
    ];
    let calls = 0, tokensIn = 0, tokensOut = 0, corrected = false;
    const result = (reply: string) => ({ reply, calls, tokensIn, tokensOut });
    while (true) {
      const a = await this.llm.chat(messages, { tools: TOOLS, allowTools: calls < MAX_STEPS - 1, signal });
      calls++; tokensIn += a.tokensIn; tokensOut += a.tokensOut;
      if (a.toolCalls.length && calls < MAX_STEPS) {
        messages.push({ role: 'assistant', content: a.content || null, tool_calls: a.toolCalls });
        for (const [i, c] of a.toolCalls.entries())
          messages.push({ role: 'tool', tool_call_id: c.id, content: i < 8 ? turn.call(c.function.name, c.function.arguments) : 'ERROR: too many calls at once.' });
        continue;
      }
      const reply = clean(a.content);
      const bad = reply ? problem(reply, turn, input) : 'You sent no text.';
      if (!bad) return result(reply);
      if (!corrected && calls < MAX_STEPS) {
        corrected = true;
        messages.push({ role: 'assistant', content: a.content || '(no text)' }, { role: 'user', content: `[From the website, not the customer] ${bad} Write the reply to the customer again, without mentioning this.` });
        continue;
      }
      // still wrong: keep the checked cards and buttons, drop the model's words
      this.log.warn(`reply replaced: ${bad}`);
      if (!turn.hasOutput) throw new Error('no usable reply');
      return result(turn.added ? 'That is in your bag.' : 'Here is what I would suggest.');
    }
  }

  private spend() {
    const today = new Date().toISOString().slice(0, 10);
    if (today !== this.day) { this.day = today; this.used = 0; }
    if (this.used >= this.config.AI_DAILY_LIMIT) {
      this.log.warn(`AI_DAILY_LIMIT of ${this.config.AI_DAILY_LIMIT} reached`);
      throw new ServiceUnavailableException('The daily AI limit is reached.');
    }
    this.used++;
  }
}
