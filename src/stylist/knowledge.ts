import type { View } from './types.js';

/* What the Stylist may say about the House. These are the website's own placeholder answers
   (lib/assistant.ts). Replace them with YAFFAH's approved policies before launch. */
export const HELP = {
  order_tracking: { say: 'Orders can be followed on the order tracking page with the order number and email. You cannot see orders yourself.', links: [['/care/track-order', 'Track an order']] },
  returns: { say: 'Start a return by writing to client care with the order number. Keep the tags on and pack it in its YAFFAH box. Quantities are limited, so ask before exchanging a size.', links: [['/care/returns', 'Returns'], ['/care/contact', 'Contact client care']] },
  shipping: { say: 'Every order is packed by hand. Delivery options, charges and any duties outside India are shown at checkout before paying.', links: [['/care/shipping', 'Shipping']] },
  fitting: { say: 'A fitting is an hour with a YAFFAH tailor, in Milan, Paris, London, India or New York. The customer picks the place and time in the fitting form.', links: [['/lookbook#fitting', 'About fittings']], open: 'fitting' },
  sizing: { say: 'Use the size chart below. Between sizes, suggest a fitting.', links: [['/care/size-guide', 'Full size guide']], open: 'size' },
  garment_care: { say: 'Most silks are dry clean only. Steam on low, never iron a print directly, store on a padded hanger away from sunlight.', links: [['/care/care-guide', 'Care guide']] },
  gifts: { say: 'Orders arrive in a YAFFAH box. Tick "This is a gift" in the bag and a note is written by hand on a card.', links: [['/bag', 'Your bag']] },
  payment: { say: 'Payment options are shown at checkout on a secure payment page. Never ask for card details.', links: [['/checkout', 'Checkout']] },
  privacy: { say: 'The privacy policy explains how details are used.', links: [['/legal/privacy', 'Privacy policy']] },
  person: { say: 'Client care replies to every message: client.care@yaffah.co.', links: [['/care/contact', 'Contact client care']], open: 'enquire' },
} as const satisfies Record<string, { say: string; links: readonly (readonly [string, string])[]; open?: View }>;
export type Topic = keyof typeof HELP;
export const TOPICS = Object.keys(HELP) as [Topic, ...Topic[]];
