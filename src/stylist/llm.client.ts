import { Inject, Injectable, Logger } from '@nestjs/common';
import { CONFIG, type Config } from '../config.js';

export type ToolCall = { id: string; type: 'function'; function: { name: string; arguments: string } };
export type Message =
  | { role: 'system' | 'user'; content: string }
  | { role: 'assistant'; content: string | null; tool_calls?: ToolCall[] }
  | { role: 'tool'; tool_call_id: string; content: string };
export type Answer = { content: string; toolCalls: ToolCall[]; tokensIn: number; tokensOut: number };

type Request = { path: string; headers: Record<string, string>; body: object };
type Tool = { function: { name: string; description: string; parameters: unknown } };

/** Claude models on Amazon Bedrock speak Anthropic's Messages format. Their address ends in /anthropic. */
export const isClaudeUrl = (url: string) => /\/anthropic\/?$/.test(url);

/** Qwen and most other models: the OpenAI chat completions format (Bedrock, OpenRouter). */
function openAiRequest(c: Config, messages: Message[], tools: Tool[], allowTools: boolean): Request {
  const openRouter = new URL(c.LLM_BASE_URL).hostname.endsWith('openrouter.ai');
  return {
    path: '/chat/completions', headers: { Authorization: `Bearer ${c.LLM_API_KEY}` },
    body: {
      model: c.LLM_MODEL, messages, temperature: 0.4, max_tokens: 700, tools, tool_choice: allowTools ? 'auto' : 'none',
      // OpenRouter: only hosts that support tools and do not keep prompts for training
      ...(openRouter ? { provider: { data_collection: 'deny', require_parameters: true } } : {}),
    },
  };
}
function openAiAnswer(j: any): Answer | undefined {
  const m = j.choices?.[0]?.message;
  return m && { content: m.content ?? '', toolCalls: m.tool_calls ?? [], tokensIn: j.usage?.prompt_tokens ?? 0, tokensOut: j.usage?.completion_tokens ?? 0 };
}

function claudeRequest(c: Config, messages: Message[], tools: Tool[], allowTools: boolean): Request {
  const out: { role: 'user' | 'assistant'; content: object[] }[] = [];
  const add = (role: 'user' | 'assistant', ...content: object[]) => {
    const last = out.at(-1);
    if (last?.role === role) last.content.push(...content); else out.push({ role, content });
  };
  for (const m of messages) {
    if (m.role === 'tool') add('user', { type: 'tool_result', tool_use_id: m.tool_call_id, content: m.content });
    else if (m.role === 'user') add('user', { type: 'text', text: m.content });
    else if (m.role === 'assistant') {
      const calls = (m.tool_calls ?? []).map(t => ({ type: 'tool_use', id: t.id, name: t.function.name, input: JSON.parse(t.function.arguments) }));
      const text = m.content?.trim() || (calls.length ? '' : '(no text)');
      add('assistant', ...(text ? [{ type: 'text', text }] : []), ...calls);
    }
  }
  return {
    path: '/v1/messages', headers: { 'x-api-key': c.LLM_API_KEY!, 'anthropic-version': '2023-06-01' },
    body: {
      model: c.LLM_MODEL, max_tokens: 700, messages: out,
      // the rules and the collection are the same for every shopper, so they are cached and cost less when reused
      system: [{ type: 'text', text: messages.filter(m => m.role === 'system').map(m => m.content).join('\n\n'), cache_control: { type: 'ephemeral' } }],
      tools: tools.map(({ function: t }) => ({ name: t.name, description: t.description, input_schema: t.parameters })),
      tool_choice: { type: allowTools ? 'auto' : 'none' },
      // quick, short replies. No temperature: newer Claude models refuse it
      thinking: { type: 'disabled' },
    },
  };
}
function claudeAnswer(j: any): Answer | undefined {
  if (!Array.isArray(j.content)) return;
  const u = j.usage ?? {};
  return {
    content: j.content.filter((b: any) => b.type === 'text').map((b: any) => b.text).join(''),
    toolCalls: j.content.filter((b: any) => b.type === 'tool_use').map((b: any) => ({ id: b.id, type: 'function', function: { name: b.name, arguments: JSON.stringify(b.input ?? {}) } })),
    tokensIn: (u.input_tokens ?? 0) + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0), tokensOut: u.output_tokens ?? 0,
  };
}

/** The AI model. LLM_BASE_URL decides where it is and which of the two formats it speaks. */
@Injectable()
export class LlmClient {
  private readonly log = new Logger('Model');
  constructor(@Inject(CONFIG) private readonly config: Config) {}
  get on() { return !!this.config.LLM_API_KEY; }

  async chat(messages: Message[], opts: { tools: Tool[]; allowTools: boolean; signal: AbortSignal }): Promise<Answer> {
    const claude = isClaudeUrl(this.config.LLM_BASE_URL);
    const q = (claude ? claudeRequest : openAiRequest)(this.config, messages, opts.tools, opts.allowTools);
    for (let attempt = 0; ; attempt++) {
      const r = await fetch(this.config.LLM_BASE_URL.replace(/\/$/, '') + q.path, {
        method: 'POST', body: JSON.stringify(q.body), signal: opts.signal, headers: { 'Content-Type': 'application/json', ...q.headers },
      });
      if (r.ok) {
        const j = (await r.json()) as any;
        const a = (claude ? claudeAnswer : openAiAnswer)(j);
        if (!a) { this.log.error(`No answer: ${j.error?.message?.slice(0, 200) ?? 'empty response'}`); throw new Error('Model gave no answer'); }
        return a;
      }
      const why = (await r.text()).slice(0, 300);
      if (attempt === 0 && (r.status === 429 || r.status >= 500)) { await new Promise(f => setTimeout(f, 700)); continue; }
      this.log.error(`${r.status} from ${new URL(this.config.LLM_BASE_URL).hostname}: ${why}`);
      throw new Error(`Model service returned ${r.status}`);
    }
  }
}
