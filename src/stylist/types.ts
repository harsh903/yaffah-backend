import { z } from 'zod';

/** The website's AssistantReply (lib/assistant.ts). Keep the two in step. */
export type View = 'bag' | 'size' | 'fitting' | 'enquire' | 'interest';
export type Action = { type: 'add'; id: string; size: string } | { type: 'remove'; id: string } | { type: 'open'; view: View; id?: string };
export type Reply = {
  reply: string;
  picks: { id: string; reason: string }[];
  actions?: Action[];
  links?: { href: string; label: string }[];
  askSize?: { id: string; sizes: string[] };
};

const id = z.string().max(200);
export const Ask = z.object({
  q: z.string().trim().min(1).max(300),
  occasion: z.enum(['wedding', 'evening', 'escape']).optional(),
  bag: z.array(z.object({ id, size: z.string().max(60), qty: z.number().int().min(1).max(99) })).max(50).default([]),
  productId: id.optional(),
  lastPicks: z.array(id).max(3).default([]),
  /** earlier turns, oldest first; kept in the shopper's browser, not stored here */
  history: z.array(z.object({ q: z.string().max(300), reply: z.string().max(1500) })).max(8).default([]),
});
export type AskInput = z.infer<typeof Ask>;
