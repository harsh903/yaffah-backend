export const PRODUCTS = /* GraphQL */ `
query Products($after: String, $country: CountryCode) @inContext(country: $country) {
  products(first: 50, after: $after) {
    pageInfo { hasNextPage endCursor }
    nodes {
      id handle title description productType tags
      images(first: 3) { nodes { url(transform: { maxWidth: 1400 }) } }
      metafields(identifiers: [
        { namespace: "custom", key: "fabric" }, { namespace: "custom", key: "colour" }, { namespace: "custom", key: "fit" }
      ]) { key value }
      variants(first: 100) {
        nodes { id availableForSale price { amount currencyCode } selectedOptions { name value } }
      }
    }
  }
}`;

export const CART_CREATE = /* GraphQL */ `
mutation CartCreate($input: CartInput!, $country: CountryCode) @inContext(country: $country) {
  cartCreate(input: $input) {
    cart { id checkoutUrl lines(first: 100) { nodes { quantity merchandise { ... on ProductVariant { id } } } } }
    userErrors { field message }
    warnings { code message }
  }
}`;

export const CART_EXISTS = /* GraphQL */ `query Cart($id: ID!) { cart(id: $id) { id } }`;

/* Admin API. Asks for no address, phone or payment details. */
export const ORDER = /* GraphQL */ `
query Order($query: String!) {
  orders(first: 5, query: $query) {
    nodes {
      name email processedAt cancelledAt displayFulfillmentStatus
      currentTotalPriceSet { shopMoney { amount currencyCode } }
      lineItems(first: 50) { nodes { title variantTitle quantity } }
      fulfillments(first: 10) { displayStatus trackingInfo(first: 5) { company number url } }
    }
  }
}`;
