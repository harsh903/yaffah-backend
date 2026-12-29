import { z } from 'zod';
import { freeSizes, inr, soldOut, type Product } from '../catalogue/types.js';
import { HELP, TOPICS } from './knowledge.js';
import type { Action, AskInput, Reply } from './types.js';

const id = z.string().max(200);
const Args = {
  suggest_pieces: z.object({ pieces: z.array(z.object({ id, reason: z.string().trim().min(1).max(60) })).min(1).max(3) }),
  add_to_bag: z.object({ id, size: z.string().max(60).nullish() }),
  remove_from_bag: z.object({ id }),
  show_bag: z.object({}),
  show_help: z.object({ topics: z.array(z.enum(TOPICS)).min(1).max(3) }),
  show_interest: z.object({ id }),
} as const;
type Name = keyof typeof Args;

const ABOUT: Record<Name, string> = {
  suggest_pieces: 'Show one to three available pieces as cards under your reply. Use it whenever you recommend pieces. "reason" is a label of at most five words, such as "The ceremony".',
  add_to_bag: 'Add one piece to the bag. Only when the customer asks for it. Leave size out if they have not said it. Call once per piece.',
  remove_from_bag: 'Take a piece out of the bag. Only when the customer asks.',
  show_bag: 'Give a button that opens the bag.',
  show_help: 'Give the links and forms for a client care topic. Use it with every client care answer.',
  show_interest: 'Give the form that tells the House a customer wants a sold out piece.',
};
export const TOOLS = (Object.keys(Args) as Name[]).map(name => {
  const { $schema, ...parameters } = z.toJSONSchema(Args[name]) as Record<string, unknown>;
  return { type: 'function' as const, function: { name, description: ABOUT[name], parameters } };
});

/** One message from a customer. The model asks for things by tool; this decides whether they
    happen. Only what passes here reaches the website, whatever the model writes. */
export class Turn {
  private picks: Reply['picks'] = [];
  private actions: Action[] = [];
  private links = new Map<string, string>();
  private askSize?: Reply['askSize'];
  private bag: AskInput['bag'];

  constructor(private readonly products: Product[], bag: AskInput['bag']) { this.bag = bag.map(l => ({ ...l })); }

  get added() { return this.actions.some(a => a.type === 'add'); }
  get hasOutput() { return this.picks.length > 0 || this.actions.length > 0 || this.links.size > 0; }
  /** Rupee amounts the reply may mention. */
  amounts() {
    const sum = (ids: string[]) => ids.reduce((n, i) => n + (this.find(i)?.price ?? 0), 0);
    return new Set([0, ...this.products.map(p => p.price), ...this.bag.map(l => (this.find(l.id)?.price ?? 0) * l.qty), this.bagTotal(), sum(this.picks.map(p => p.id))]);
  }
  bagText() {
    return this.bag.length ? `${this.bag.map(l => `${l.qty} x ${this.find(l.id)?.name ?? 'a piece no longer sold'} (${l.id}) in ${l.size}`).join('; ')}. Subtotal ${inr(this.bagTotal())} before delivery.` : 'empty';
  }

  /** Runs a tool call and returns what the model should be told. */
  call(name: string, rawArgs: string): string {
    const schema = Args[name as Name];
    if (!schema) return 'ERROR: no such tool.';
    let json: unknown;
    try { json = JSON.parse(rawArgs || '{}'); } catch { return 'ERROR: the arguments were not valid JSON.'; }
    const r = schema.safeParse(json);
    if (!r.success) return `ERROR: ${r.error.issues.map(i => `${i.path.join('.')} ${i.message}`).join('; ')}`;
    switch (name as Name) {
      case 'suggest_pieces': return this.suggest(r.data as z.infer<typeof Args.suggest_pieces>);
      case 'add_to_bag': return this.add(r.data as z.infer<typeof Args.add_to_bag>);
      case 'remove_from_bag': return this.remove((r.data as { id: string }).id);
      case 'show_bag': this.open('bag'); return `Shown. The bag: ${this.bagText()}`;
      case 'show_interest': return this.interest((r.data as { id: string }).id);
      case 'show_help': return this.help(r.data as z.infer<typeof Args.show_help>);
    }
  }

  finish(reply: string): Reply {
    return {
      reply, picks: this.picks,
      ...(this.actions.length ? { actions: this.actions } : {}),
      ...(this.links.size ? { links: [...this.links].map(([href, label]) => ({ href, label })) } : {}),
      ...(this.askSize ? { askSize: this.askSize } : {}),
    };
  }

  private find(i: string) { return this.products.find(p => p.id === i); }
  private bagTotal() { return this.bag.reduce((n, l) => n + (this.find(l.id)?.price ?? 0) * l.qty, 0); }
  private open(view: 'bag' | 'size' | 'fitting' | 'enquire') {
    if (!this.actions.some(a => a.type === 'open' && a.view === view)) this.actions.push({ type: 'open', view });
  }

  private suggest({ pieces }: z.infer<typeof Args.suggest_pieces>) {
    const ok: Reply['picks'] = [], notes: string[] = [];
    for (const x of pieces) {
      const p = this.find(x.id);
      if (!p) notes.push(`${x.id} is not in the collection`);
      else if (soldOut(p)) notes.push(`${p.name} is sold out`);
      else if (!ok.some(o => o.id === p.id)) ok.push({ id: p.id, reason: x.reason });
    }
    if (ok.length) this.picks = ok;
    const shown = ok.map(o => { const p = this.find(o.id)!; return `${p.name} ${inr(p.price)}`; }).join('; ');
    return `${ok.length ? `Shown: ${shown}.` : 'ERROR: nothing shown.'}${notes.length ? ` Not shown: ${notes.join('; ')}. Do not recommend these.` : ''}`;
  }

  private add({ id: i, size }: z.infer<typeof Args.add_to_bag>) {
    const p = this.find(i);
    if (!p) return 'NOT ADDED: that id is not in the collection.';
    const free = freeSizes(p);
    if (!free.length) return `NOT ADDED: ${p.name} is sold out. Offer show_interest.`;
    const s = size ? free.find(f => f.toLowerCase() === size.trim().toLowerCase()) : free.length === 1 ? free[0] : undefined;
    if (!s) {
      this.askSize = { id: p.id, sizes: free };
      return `NOT ADDED: ${size ? `${p.name} is not available in ${size}` : 'no size given'}. Ask which size they would like. Available: ${free.join(', ')}.`;
    }
    this.actions.push({ type: 'add', id: p.id, size: s });
    const line = this.bag.find(l => l.id === p.id && l.size === s);
    if (line) line.qty++; else this.bag.push({ id: p.id, size: s, qty: 1 });
    if (this.askSize?.id === p.id) this.askSize = undefined;
    this.open('bag');
    return `Added ${p.name} in ${s}, ${inr(p.price)}. The bag: ${this.bagText()}`;
  }

  private remove(i: string) {
    const p = this.find(i);
    if (!this.bag.some(l => l.id === i)) return `NOT REMOVED: ${p?.name ?? i} is not in the bag.`;
    this.bag = this.bag.filter(l => l.id !== i);
    this.actions.push({ type: 'remove', id: i });
    this.open('bag');
    return `Removed ${p?.name ?? i}. The bag: ${this.bagText()}`;
  }

  private interest(i: string) {
    const p = this.find(i);
    if (!p) return 'ERROR: that id is not in the collection.';
    if (!soldOut(p)) return `${p.name} is available in ${freeSizes(p).join(', ')}, so there is no need for this.`;
    this.actions.push({ type: 'open', view: 'interest', id: p.id });
    return `Form shown for ${p.name}. It is not a reservation.`;
  }

  private help({ topics }: z.infer<typeof Args.show_help>) {
    return topics.map(t => {
      const h: { say: string; links: readonly (readonly [string, string])[]; open?: 'size' | 'fitting' | 'enquire' } = HELP[t];
      h.links.forEach(([href, label]) => this.links.set(href, label));
      if (h.open) this.open(h.open);
      return `${t}: ${h.say}`;
    }).join('\n');
  }
}
