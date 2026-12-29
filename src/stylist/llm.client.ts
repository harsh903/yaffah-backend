import { Inject, Injectable, Logger } from '@nestjs/common';
import { CONFIG, type Config } from '../config.js';

export type ToolCall = { id: string; type: 'function'; function: { name: string; arguments: string } };
export type Message =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: ToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };
export type Answer = { content: string; toolCalls: ToolCall[]; tokensIn: number; tokensOut: number };

/** Any service with the OpenAI chat completions API: OpenRouter now, Amazon Bedrock later. */
@Injectable()
export class LlmClient {
  private readonly log = new Logger('Model');
  constructor(@Inject(CONFIG) private readonly config: Config) {}
  get on() { return !!this.config.LLM_API_KEY; }

  async chat(messages: Message[], opts: { tools: unknown[]; allowTools: boolean; signal: AbortSignal }): Promise<Answer> {
    const openRouter = new URL(this.config.LLM_BASE_URL).hostname.endsWith('openrouter.ai');
    const body = JSON.stringify({
      model: this.config.LLM_MODEL, messages, temperature: 0.4, max_tokens: 700,
      tools: opts.tools, tool_choice: opts.allowTools ? 'auto' : 'none',
      // OpenRouter: only hosts that support tools and do not keep prompts for training
      ...(openRouter ? { provider: { data_collection: 'deny', require_parameters: true } } : {}),
    });
    for (let attempt = 0; ; attempt++) {
      const r = await fetch(`${this.config.LLM_BASE_URL.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST', body, signal: opts.signal,
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${this.config.LLM_API_KEY}` },
      });
      if (r.ok) {
        const j = (await r.json()) as { choices?: { message?: { content?: string | null; tool_calls?: ToolCall[] } }[]; usage?: { prompt_tokens?: number; completion_tokens?: number }; error?: { message?: string } };
        const m = j.choices?.[0]?.message;
        if (!m) { this.log.error(`No answer: ${j.error?.message?.slice(0, 200) ?? 'empty response'}`); throw new Error('Model gave no answer'); }
        return { content: m.content ?? '', toolCalls: m.tool_calls ?? [], tokensIn: j.usage?.prompt_tokens ?? 0, tokensOut: j.usage?.completion_tokens ?? 0 };
      }
      const why = (await r.text()).slice(0, 300);
      if (attempt === 0 && (r.status === 429 || r.status >= 500)) { await new Promise(f => setTimeout(f, 700)); continue; }
      this.log.error(`${r.status} from the model service: ${why}`);
      throw new Error(`Model service returned ${r.status}`);
    }
  }
}
