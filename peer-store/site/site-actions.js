// Registers Quillbrook Market's actions with the agent runtime ("actions.module" in agent-manifest.json).
// The rules live in shop.js; this file only describes them to the agents.

export class ShopActions {
  /**
   * :param shop: Returns the Shop.
   * :param page: Returns the page object (sign scanned, shelf map), or null where there is no page.
   */
  static definitions(shop, page) {
    const none = { type: "object", properties: {}, additionalProperties: false };
    return [
      {
        name: "shop_info", effect: "read", inputSchema: none,
        description: "What Quillbrook Market is, its opening hours, the signs in the shop, what this site cannot do, and the link to its page. Call it for questions about the shop itself.",
        execute: () => shop().info(),
      },
      {
        name: "find_product", effect: "read",
        inputSchema: {
          type: "object", additionalProperties: false, required: ["query"],
          properties: { query: { type: "string", minLength: 1, maxLength: 80, description: "The product in the visitor's words, any language, or a product id." } },
        },
        description: "Look a product up in the shelf plan: id, name, aisle, bay, shelf and price. Says where it belongs, not how many are left. Call it before answering about any product.",
        execute: (args) => {
          const products = shop().find(args.query);
          return products.length ? { found: products.length, products } : { found: 0, products: [], meaning: "The shelf plan has no such product. Offer website_list_aisles." };
        },
      },
      {
        name: "list_aisles", effect: "read", inputSchema: none,
        description: "The aisles of the shop and the products the shelf plan puts in each.",
        execute: () => ({ aisles: shop().aisles() }),
      },
      {
        name: "route_from_sign", effect: "read",
        inputSchema: {
          type: "object", additionalProperties: false, required: ["product_id"],
          properties: {
            product_id: { type: "string", minLength: 1, maxLength: 40, description: "Product id from website_find_product." },
            sign: { type: "string", maxLength: 4, description: "Code of the sign where the visitor stands, such as S2. Leave out to use the sign the visitor scanned, or the entrance." },
          },
        },
        description: "The way on foot from a sign in the shop to a product: steps with metres, read from the floor plan. Changes nothing.",
        execute: (args) => {
          const route = shop().route(args.product_id, args.sign || page()?.sign || "");
          if (!route.ok) return route;
          const { path: _line, ...facts } = route;
          return facts;
        },
      },
      {
        name: "show_on_shelf_map", effect: "write",
        inputSchema: {
          type: "object", additionalProperties: false, required: ["product_id"],
          properties: { product_id: { type: "string", minLength: 1, maxLength: 40, description: "Product id from website_find_product." } },
        },
        description: "Call it only when the visitor asks to see a product on the map. Marks the product and the way to it on the shelf map of the page. Only changes what the map shows.",
        execute: (args) => {
          const view = page();
          if (!view) return { ok: false, reason: "There is no shelf map here. The map is on the shop's own page." };
          return view.show(args.product_id);
        },
      },
    ];
  }
}

export async function registerActions(actions) {
  // The page object: the same one the visitor's clicks use.
  const { App } = await import("./script.js");
  for (const action of ShopActions.definitions(() => App.shop, () => App)) actions.register(action);
}
