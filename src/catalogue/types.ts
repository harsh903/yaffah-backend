import placeholder from './placeholder.json' with { type: 'json' };

/** The product shape the website already uses. `variants` stays inside the backend. */
export type Product = Omit<(typeof placeholder)['products'][number], 'soldOutSizes'> & { soldOutSizes: string[]; variants?: Record<string, string> };
export type Source = 'placeholder' | 'shopify';
export type Catalogue = { source: Source; products: Product[] };

export const isOut = (p: Product, size: string) => p.soldOutSizes.includes(size);
export const freeSizes = (p: Product) => p.sizes.filter(s => !isOut(p, s));
export const soldOut = (p: Product) => freeSizes(p).length === 0;
export const inr = (n: number) => '₹' + n.toLocaleString('en-IN');
