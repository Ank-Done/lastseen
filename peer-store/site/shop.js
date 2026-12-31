// Quillbrook Market: the shelf plan and the rules that read it. No page, no network, no storage.
// Everything here is invented for the demonstration. Distances are metres on the floor plan.

/** Floor plan: 22 m wide (x), 14 m deep (y). The entrance is at the bottom left; aisles run bottom to top. */
export const PLAN = {
  width: 22, depth: 14,
  frontWalkY: 2,   // the cross walk in front of the aisles
  aisleStartY: 3.5, aisleEndY: 12.5, bayLength: 1.5,
  aisles: [
    { id: 1, x: 4, name: "Fruit, vegetables and bread" },
    { id: 2, x: 8, name: "Milk, oat drinks and eggs" },
    { id: 3, x: 12, name: "Rice, pasta, tins and oil" },
    { id: 4, x: 16, name: "Cleaning, candles and paper" },
    { id: 5, x: 20, name: "Batteries, bulbs, cables and tools" },
  ],
  signs: [
    { id: "S1", name: "Entrance", x: 1.5, y: 2 },
    { id: "S2", name: "Front of aisle 2", x: 8, y: 2 },
    { id: "S3", name: "Front of aisle 4", x: 16, y: 2 },
    { id: "S4", name: "Tills", x: 12, y: 0.8 },
  ],
};

/** Shelf 1 is the lowest, 5 the highest. Bay 1 is nearest the front walk. Prices in Mexican pesos. */
export const PRODUCTS = [
  ["p-apples", "Apples, 1 kg", ["manzanas", "apple"], 1, 1, 3, 42],
  ["p-bananas", "Bananas, 1 kg", ["platanos", "banana"], 1, 2, 3, 24],
  ["p-bread", "Wholemeal bread", ["pan integral", "bread", "pan"], 1, 5, 2, 38],
  ["p-tortillas", "Corn tortillas, 1 kg", ["tortillas de maiz"], 1, 6, 2, 26],
  ["p-milk", "Milk, 1 l", ["leche"], 2, 1, 2, 27],
  ["p-oat", "Oat drink, 1 l", ["oat milk", "bebida de avena", "leche de avena"], 2, 2, 3, 44],
  ["p-eggs", "Eggs, 12", ["huevos", "egg"], 2, 4, 2, 52],
  ["p-yogurt", "Plain yogurt, 900 g", ["yogur", "yoghurt"], 2, 3, 4, 39],
  ["p-rice", "Rice, 1 kg", ["arroz"], 3, 1, 1, 31],
  ["p-pasta", "Spaghetti, 500 g", ["pasta", "espagueti"], 3, 2, 3, 19],
  ["p-beans", "Black beans, tin", ["frijoles", "beans"], 3, 3, 2, 17],
  ["p-oil", "Sunflower oil, 1 l", ["aceite", "oil"], 3, 5, 3, 49],
  ["p-salt", "Sea salt, 1 kg", ["sal", "salt"], 3, 6, 4, 14],
  ["p-soap", "Dish soap, 750 ml", ["jabon", "lavatrastes", "washing-up liquid"], 4, 1, 3, 33],
  ["p-candles", "Candles, pack of 6", ["velas", "candle"], 4, 3, 4, 45],
  ["p-paper", "Kitchen paper, 2 rolls", ["papel de cocina", "paper towels"], 4, 4, 2, 36],
  ["p-bags", "Bin bags, 30", ["bolsas de basura", "trash bags"], 4, 6, 1, 41],
  ["p-aa", "AA batteries, pack of 4", ["pilas aa", "pilas", "batteries", "aa"], 5, 1, 4, 69],
  ["p-aaa", "AAA batteries, pack of 4", ["pilas aaa", "pilas", "batteries", "aaa"], 5, 1, 3, 69],
  ["p-coin", "CR2032 coin cell, pack of 2", ["pila de boton", "coin battery", "cr2032", "tracker battery"], 5, 2, 5, 58],
  ["p-bulb", "LED bulb, warm white", ["foco", "bulb", "bombilla"], 5, 3, 3, 47],
  ["p-usbc", "USB-C cable, 1 m", ["cable usb c", "charger cable", "cable de carga"], 5, 4, 3, 99],
  ["p-tape", "Clear tape", ["cinta adhesiva", "tape", "diurex"], 5, 5, 2, 22],
  ["p-keyring", "Key ring with tag", ["llavero", "key tag", "keyring"], 5, 6, 4, 35],
].map(([id, name, otherNames, aisle, bay, shelf, price]) => ({ id, name, otherNames, aisle, bay, shelf, price }));

const plain = (text) => String(text).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const round = (n) => Math.round(n * 2) / 2;

/** Reads the shelf plan. One object per page or per bridge frame; it holds no visitor data. */
export class Shop {
  info() {
    return {
      name: "Quillbrook Market",
      what: "A small neighbourhood supermarket (invented for a demonstration). This site shows the shelf plan: which aisle and shelf a product belongs on, its price, and the way from a sign in the shop.",
      openingHours: "Every day, 8:00 to 21:00",
      cannot: ["take orders", "reserve or deliver", "show how many are left on the shelf", "take payment"],
      currency: "MXN",
      signs: PLAN.signs.map((s) => ({ id: s.id, name: s.name })),
      page: new URL("./", import.meta.url).href,
    };
  }

  aisles() {
    return PLAN.aisles.map((a) => ({
      aisle: a.id, holds: a.name,
      products: PRODUCTS.filter((p) => p.aisle === a.id).map((p) => p.name),
    }));
  }

  /** Products whose name or other names hold every word of the query, best first. */
  find(query) {
    const words = plain(query).split(" ").filter(Boolean);
    if (!words.length) return [];
    const scored = [];
    for (const product of PRODUCTS) {
      const names = [product.name, ...product.otherNames].map(plain);
      const whole = plain(query);
      let score = 0;
      if (product.id === query.trim()) score = 5;
      else if (names.some((n) => n === whole)) score = 4;
      else if (names.some((n) => words.every((w) => n.split(" ").includes(w)))) score = 3;
      else if (names.some((n) => words.every((w) => n.includes(w)))) score = 2;
      else if (names.some((n) => words.some((w) => w.length > 3 && n.includes(w)))) score = 1;
      if (score) scored.push({ score, product });
    }
    scored.sort((a, b) => b.score - a.score);
    const best = scored.length ? scored[0].score : 0;
    return scored.filter((s) => s.score >= Math.min(best, 2)).slice(0, 8).map((s) => this.describe(s.product));
  }

  describe(product) {
    return {
      id: product.id, name: product.name, aisle: product.aisle,
      aisleHolds: PLAN.aisles.find((a) => a.id === product.aisle).name,
      bay: product.bay, shelf: product.shelf, shelfWords: ["", "bottom shelf", "low shelf", "middle shelf", "high shelf", "top shelf"][product.shelf],
      price: product.price, currency: "MXN",
      note: "From the shelf plan: where it belongs, not a count of what is left.",
    };
  }

  spot(product) {
    const aisle = PLAN.aisles.find((a) => a.id === product.aisle);
    return { x: aisle.x, y: PLAN.aisleStartY + (product.bay - 0.5) * PLAN.bayLength };
  }

  /** The way on foot from a sign to a product: along the front walk, then up the aisle. */
  route(productId, signId) {
    const product = PRODUCTS.find((p) => p.id === productId);
    if (!product) return { ok: false, reason: "No product with that id. Use an id from find_product.", field: "product_id" };
    const sign = signId ? PLAN.signs.find((s) => s.id === String(signId).toUpperCase()) : PLAN.signs[0];
    if (!sign) return { ok: false, reason: `No sign with that code. The signs are ${PLAN.signs.map((s) => s.id).join(", ")}.`, field: "sign" };
    const spot = this.spot(product);
    const steps = [];
    const toWalk = Math.abs(sign.y - PLAN.frontWalkY);
    if (toWalk > 0.2) steps.push({ do: "Walk to the front walk, the wide path in front of the aisles", metres: round(toWalk) });
    const along = spot.x - sign.x;
    if (Math.abs(along) > 0.5) steps.push({ do: `With the tills behind you, go ${along > 0 ? "right" : "left"} along the front walk to aisle ${product.aisle}`, metres: round(Math.abs(along)) });
    steps.push({ do: `Go into aisle ${product.aisle} (${PLAN.aisles.find((a) => a.id === product.aisle).name})`, metres: round(spot.y - PLAN.frontWalkY) });
    steps.push({ do: `It is in bay ${product.bay}, on the ${this.describe(product).shelfWords}`, metres: 0 });
    return {
      ok: true, product: this.describe(product), from: { sign: sign.id, name: sign.name, assumed: !signId },
      steps, totalMetres: round(steps.reduce((sum, s) => sum + s.metres, 0)),
      note: "Distances are read from the floor plan and are approximate.",
      path: [[sign.x, sign.y], [sign.x, PLAN.frontWalkY], [spot.x, PLAN.frontWalkY], [spot.x, spot.y]],
    };
  }
}
