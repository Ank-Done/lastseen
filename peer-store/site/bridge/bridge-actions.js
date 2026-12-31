// The reads Quillbrook Market shares with other agent sites, through its action bridge.
// Only what the public page shows: the shelf list, the aisles and the way from a sign. For every site ("*").
// Nothing here can see the page, and nothing about the caller is asked for or stored.
import { Shop } from "../shop.js";
import { ShopActions } from "../site-actions.js";

const SHARED = ["shop_info", "find_product", "list_aisles", "route_from_sign"];

export function registerActions(actions) {
  const shop = new Shop();
  for (const action of ShopActions.definitions(() => shop, () => null)) {
    if (!SHARED.includes(action.name)) continue;
    if (action.effect !== "read") throw new Error(`Only reads are shared: ${action.name}`);
    actions.register({ ...action, availability: "bridge", callerOrigins: ["*"] });
  }
}
