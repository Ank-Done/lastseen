// The page of Quillbrook Market: search box, shelf map, and the sign the visitor scanned (?sign=S2).
// The visitor's clicks and the assistant's actions use this same object.
import { PLAN, PRODUCTS, Shop } from "./shop.js";

const SVG = "http://www.w3.org/2000/svg";
const el = (name, attrs = {}, text) => {
  const node = document.createElementNS(SVG, name);
  for (const [key, value] of Object.entries(attrs)) node.setAttribute(key, String(value));
  if (text !== undefined) node.textContent = text;
  return node;
};

export class App {
  static shop = new Shop();
  /** Code of the sign whose QR code opened this page, or "" when the page was opened another way. */
  static sign = "";
  static shownProduct = "";

  static start() {
    const asked = (new URLSearchParams(location.search).get("sign") || "").toUpperCase();
    App.sign = PLAN.signs.some((s) => s.id === asked) ? asked : "";
    const sign = PLAN.signs.find((s) => s.id === App.sign);
    document.querySelector("#sign-note").textContent = sign ? `You are at sign ${sign.id}: ${sign.name}` : "";
    document.querySelector("#network-url").textContent = new URL("quillbrook_market", new URL("./", location.href)).href;
    document.querySelector("#find-form").addEventListener("submit", (event) => {
      event.preventDefault();
      App.search(document.querySelector("#find-input").value);
    });
    App.draw();
  }

  static search(query) {
    const list = document.querySelector("#results");
    list.replaceChildren();
    const found = App.shop.find(query);
    if (!found.length) {
      const item = document.createElement("li");
      item.textContent = query.trim() ? "The shelf plan has no such product." : "Type a product.";
      list.append(item);
      return found;
    }
    for (const product of found) {
      const item = document.createElement("li");
      const name = document.createElement("strong"); name.textContent = product.name;
      const price = document.createElement("span"); price.className = "price"; price.textContent = `$${product.price}`;
      const where = document.createElement("span"); where.className = "where";
      where.textContent = `Aisle ${product.aisle}, bay ${product.bay}, ${product.shelfWords}`;
      const button = document.createElement("button"); button.type = "button"; button.textContent = "Show the way";
      button.addEventListener("click", () => App.show(product.id));
      item.append(name, price, where, button);
      list.append(item);
    }
    return found;
  }

  /** Mark a product and the way to it on the map, and write the steps under the search box. */
  static show(productId) {
    const route = App.shop.route(productId, App.sign);
    if (!route.ok) return route;
    App.shownProduct = productId;
    App.draw(route);
    const box = document.querySelector("#route");
    box.replaceChildren();
    const title = document.createElement("p");
    title.textContent = `${route.product.name}: about ${route.totalMetres} m from ${route.from.name}${route.from.assumed ? " (no sign scanned)" : ""}`;
    const steps = document.createElement("ol");
    for (const step of route.steps) {
      const item = document.createElement("li");
      item.textContent = step.metres ? `${step.do}, about ${step.metres} m` : step.do;
      steps.append(item);
    }
    box.append(title, steps);
    return { ok: true, shown: route.product.name, aisle: route.product.aisle, from: route.from.sign };
  }

  static draw(route) {
    const k = 30; // pixels per metre
    const svg = el("svg", { viewBox: `0 0 ${PLAN.width * k} ${PLAN.depth * k}`, role: "img", "aria-label": route ? `Shelf map with the way to ${route.product.name}` : "Shelf map of the five aisles" });
    const y = (metres) => (PLAN.depth - metres) * k; // the entrance is at the bottom of the picture
    svg.append(el("rect", { x: 0, y: y(PLAN.frontWalkY + 0.9), width: PLAN.width * k, height: 1.8 * k, fill: "#f4ead7" }));
    for (const aisle of PLAN.aisles) {
      for (const side of [-1.1, 0.5]) {
        svg.append(el("rect", { x: (aisle.x + side) * k, y: y(PLAN.aisleEndY), width: 0.6 * k, height: (PLAN.aisleEndY - PLAN.aisleStartY) * k, fill: "#1d6b4f", opacity: 0.85 }));
      }
      svg.append(el("text", { x: aisle.x * k, y: y(PLAN.aisleEndY + 0.4), "text-anchor": "middle", "font-size": 20, "font-family": "Trebuchet MS, sans-serif", "font-weight": 700 }, String(aisle.id)));
    }
    svg.append(el("text", { x: 1.5 * k, y: y(0.3), "text-anchor": "middle", "font-size": 14 }, "Entrance"));
    for (const sign of PLAN.signs) {
      const mine = sign.id === (route ? route.from.sign : App.sign);
      svg.append(el("circle", { cx: sign.x * k, cy: y(sign.y), r: 11, fill: mine ? "#f2c230" : "#fff", stroke: "#23301f", "stroke-width": 2 }));
      svg.append(el("text", { x: sign.x * k, y: y(sign.y) + 4, "text-anchor": "middle", "font-size": 11, "font-weight": 700 }, sign.id));
    }
    if (route) {
      const points = route.path.map(([px, py]) => `${px * k},${y(py)}`).join(" ");
      svg.append(el("polyline", { points, fill: "none", stroke: "#b3261e", "stroke-width": 4, class: "walk" }));
      const [px, py] = route.path[route.path.length - 1];
      svg.append(el("circle", { cx: px * k, cy: y(py), r: 9, fill: "#b3261e" }));
    }
    document.querySelector("#shelf-map").replaceChildren(svg);
  }
}

if (typeof document !== "undefined") App.start();
export { PRODUCTS };
