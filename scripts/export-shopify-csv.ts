/* Writes shopify-products.csv from the placeholder catalogue, to fill a Shopify development store.
   Handles are kept (p1, a1...), so the Look Book and signature pieces still find their products. */
import { writeFileSync } from 'node:fs';
import placeholder from '../src/catalogue/placeholder.json' with { type: 'json' };

const q = (v: unknown) => `"${String(v).replaceAll('"', '""')}"`;
const rows: Record<string, unknown>[] = placeholder.products.flatMap(p => p.sizes.map((size, i) => ({
  Handle: p.id,
  Title: i ? '' : p.name, 'Body (HTML)': i ? '' : p.description, Vendor: i ? '' : 'YAFFAH', Type: i ? '' : p.category, Published: i ? '' : 'TRUE',
  'Option1 Name': i ? '' : 'Size', 'Option1 Value': size,
  'Variant Inventory Tracker': 'shopify', 'Variant Inventory Qty': (p.soldOutSizes as string[]).includes(size) ? 0 : 5,
  'Variant Inventory Policy': 'deny', 'Variant Fulfillment Service': 'manual', 'Variant Price': p.price, 'Variant Requires Shipping': 'TRUE', 'Variant Taxable': 'TRUE',
  'Fabric (product.metafields.custom.fabric)': i ? '' : p.fabric, 'Colour (product.metafields.custom.colour)': i ? '' : p.colour, 'Fit (product.metafields.custom.fit)': i ? '' : p.fit,
  Status: i ? '' : 'active',
})));
const cols = Object.keys(rows[0]);
writeFileSync('shopify-products.csv', [cols.map(q).join(','), ...rows.map(r => cols.map(c => q(r[c])).join(','))].join('\n') + '\n');
console.log(`shopify-products.csv: ${placeholder.products.length} products, ${rows.length} sizes`);
