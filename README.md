# YAFFAH backend

The AI Stylist and Shopify, for the `yaffah-website` site. NestJS, Node 22.9+.

```
browser -> yaffah-website (Next.js) -> this service -> AI model (Claude Haiku or Qwen on Amazon Bedrock)
                                                   -> Shopify (products, stock, cart, orders)
```

The browser never talks to this service, so keys stay on the server.

## Start

1. `npm install`, then copy `.env.example` to `.env`.
2. Set `BACKEND_KEY` (`openssl rand -hex 32`) and `LLM_API_KEY` (your Amazon Bedrock API key).
3. `npm run dev`. The first lines say what is connected.
4. In `yaffah-website`, copy `.env.example` to `.env.local`, set the same `BACKEND_KEY`, run `npm run dev`.

Without Shopify settings it uses the 33 placeholder products, so you can try the AI straight away.
`npm run try:stylist` asks the real model twelve made-up questions and prints the answers.

## Connect Shopify

1. Use a development store first. To fill it with the placeholder products, run `npm run export:shopify`
   and import `shopify-products.csv` in Shopify under Products. The file has no photos; the website uses its own for these.
2. Set the store currency to INR. Products in another currency are hidden.
3. Install the **Headless** sales channel, create a storefront, and copy its **private** access token to
   `SHOPIFY_STOREFRONT_TOKEN`. Set `SHOPIFY_STORE` to `yourstore.myshopify.com`. Give the token access to products and carts.
4. Make the products available to the Headless channel.
5. Order tracking: create an app in the Dev Dashboard **of the organisation that owns the store**, with `read_orders`
   and protected customer data access for email. Install it and set `SHOPIFY_CLIENT_ID` and `SHOPIFY_CLIENT_SECRET`.
   Shopify gives the last 60 days of orders unless you ask for `read_all_orders`.

What each product needs:

| Website | Shopify |
|---|---|
| Category | Product type (or a tag): dresses, kaftans, separates, swimwear, evening, accessories |
| Sizes | An option named `Size`. Without one it is "One size" |
| Fabric, colour, fit | Metafields `custom.fabric`, `custom.colour`, `custom.fit`, with Storefront access on |
| Address on the site | The handle: `/product/<handle>` |
| Photos | The first three |

A product that does not fit is hidden, and the log says why. The site shows one price per product, so give every size the same price.
Changes reach the site in about two minutes. Stock is checked again at checkout.
The Look Book and signature pieces find products by the ids in the website's `lib/catalogue.json` (`p1`, `a1`...).

## Choose the AI model

`.env.example` has three ready sets: Claude Haiku 5.5 on Bedrock, Qwen on Bedrock, and OpenRouter. Use one, and change all three
`LLM_` lines together. The key for Bedrock is an **Amazon Bedrock API key**, not an AWS access key. Then run `npm run try:stylist`.

The Haiku model id starts with `in.`, which keeps requests in AWS Mumbai and Hyderabad. An id that starts with `global.` can be
answered in other countries. Before launch, check your Bedrock data retention setting.

**OpenRouter is for testing with made-up details only.** It is an outside company.

## How the Stylist works

- `src/stylist/prompt.ts`: tone, rules, size chart and the collection.
- `src/stylist/knowledge.ts`: client care answers. **These are placeholders; replace them with approved policies.**
- `src/stylist/turn.ts`: the only things the model can do: show pieces, add or remove from the bag, open forms and links. Each is checked against real stock.
- `src/stylist/stylist.service.ts`: catches prices that do not exist and false claims of adding to the bag. Wrong once, it is asked to correct itself; wrong twice, its words are dropped.
- It cannot see orders, take payment or book a fitting. It gives the page or form.
- Emails, phone and card numbers in a message are removed before it goes to the model.
- Chats are kept in the shopper's browser for the visit. Nothing is stored here, and message text is not logged.
- If the AI fails, or passes `AI_DAILY_LIMIT`, the website answers with its own rules.

## Endpoints

All but `/health` need the `x-yaffah-key` header.

| | |
|---|---|
| `POST /stylist` | One chat message |
| `GET /catalogue` | Products and stock |
| `POST /checkout` | Bag to Shopify cart; returns the checkout address |
| `POST /checkout/status` | Whether the cart has been paid for |
| `POST /orders/track` | Order status by number and email |
| `GET /health` | For the host's health check |

Limits per shopper: 15 requests a minute and 300 a day for each endpoint, 5 and 30 for order tracking. Counts are in memory, so with
more than one copy running, use a shared store such as Redis.

## Tests

`npm test`. The AI service and Shopify are stand-ins; the storefront queries are checked against Shopify's schema.
