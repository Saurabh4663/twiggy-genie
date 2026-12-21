import { DatabaseSync } from "node:sqlite";
import { randomBytes, createHash } from "node:crypto";
import { z } from "zod";
import raw from "./data/restaurants.json" with { type: "json" };
import dishes from "./data/dishes.json" with { type: "json" };
export const restaurants = raw.map(({ description, ...safe }) => safe);
export const db = new DatabaseSync(process.env.DB_PATH || "twiggy.sqlite");
db.exec(
  "PRAGMA journal_mode=WAL; PRAGMA foreign_keys=ON; CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY,email TEXT UNIQUE,password TEXT,profile TEXT NOT NULL,cart TEXT DEFAULT '{}',chat TEXT DEFAULT '{}'); CREATE TABLE IF NOT EXISTS sessions(hash TEXT PRIMARY KEY,uid INTEGER REFERENCES users,expires INTEGER); CREATE TABLE IF NOT EXISTS previews(uid INTEGER PRIMARY KEY REFERENCES users,hash TEXT,expires INTEGER,snapshot TEXT); CREATE TABLE IF NOT EXISTS orders(id TEXT PRIMARY KEY,uid INTEGER REFERENCES users,placed INTEGER,receipt TEXT,cancelled INTEGER DEFAULT 0); CREATE INDEX IF NOT EXISTS history ON orders(uid,placed)",
);
export const sql = (s) => db.prepare(s),
  secret = () => randomBytes(32).toString("hex"),
  hash = (s) => createHash("sha256").update(s).digest("hex");
export class Rule extends Error {}
export function check(ok, msg) {
  if (!ok) throw new Rule(msg);
}
export const centers = {
  Bengaluru: [12.9716, 77.5946],
  Delhi: [28.6139, 77.209],
  Chennai: [13.0827, 80.2707],
  Hyderabad: [17.385, 78.4867],
  Pune: [18.5204, 73.8567],
  Mumbai: [19.076, 72.8777],
};
export const canonical = (x) =>
  x
    .trim()
    .toLowerCase()
    .replace(/[- ]/g, "_")
    .replace(/s$/, "")
    .replace(/^milk$/, "dairy")
    .replace(/^soya$/, "soy");
const allergens = z
  .array(z.string().trim().min(1).max(40).transform(canonical))
  .max(30);
export const profile = z
  .object({
    diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]),
    allergens: allergens.default([]),
    city: z.enum(Object.keys(centers)),
    budget: z.number().int().positive().max(100000).default(2000),
    address: z.string().max(240).default("City centre"),
    lat: z.number().min(-90).max(90).optional(),
    lng: z.number().min(-180).max(180).optional(),
  })
  .refine((p) => (p.lat == null) === (p.lng == null));
const num = z.number(),
  str = z.string(),
  qty = num.int().min(1).max(100),
  rid = str.regex(/^R\d{3}$/),
  did = str.regex(/^D\d{4}$/);
const dish = z.object({
  id: did,
  restaurant_id: rid,
  name: str,
  veg_type: str,
  jain_friendly: z.boolean(),
  spice_level: num,
  allergens: z.array(str),
  price: num,
  prep_minutes: num,
  rating: num,
  eta_minutes: num,
});
const restaurant = z.object({
  id: rid,
  name: str,
  city: str,
  cuisine: str,
  rating: num,
  is_open: z.boolean(),
  travel_minutes: num,
  eta_minutes: num.nullable(),
  dishes: z.array(dish),
});
const cart = z.object({
  items: z.array(dish.extend({ quantity: qty })),
  total: num,
  eta_minutes: num,
  restaurant: str,
  budget: num,
});
const order = z.object({
  order_id: str,
  status: z.enum([
    "PLACED",
    "ACCEPTED",
    "PREPARING",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
    "CANCELLED",
  ]),
  placed_at: num,
  cart,
});
const filters = {
  query: str.max(100).optional(),
  cuisine: str.optional(),
  veg: z.boolean().optional(),
  max_price: num.optional(),
  min_rating: num.optional(),
  max_eta: num.optional(),
  min_spice: num.optional(),
  max_spice: num.optional(),
  jain: z.boolean().optional(),
  exclude_allergens: allergens.optional(),
};
const spec = (description, input, output) => ({
  description,
  input: z.object(input).strict(),
  output,
});
export const specs = {
  search_restaurants: spec(
    "Open local restaurants with matching dishes. query matches restaurant or dish. Prices in INR, min_rating for restaurant, max_eta in minutes. Profile restrictions always apply.",
    { ...filters, city: str.optional() },
    z.object({ restaurants: z.array(restaurant) }),
  ),
  get_menu: spec(
    "Profile-compatible menu including availability.",
    { restaurant_id: rid, ...filters },
    restaurant,
  ),
  add_to_cart: spec(
    "Add quantity to one restaurant cart. Optional max_total further limits budget.",
    { dish_id: did, quantity: qty.default(1), max_total: num.optional() },
    cart,
  ),
  update_cart: spec(
    "Set quantity, remove with zero, or replace atomically.",
    {
      dish_id: did,
      quantity: qty.or(z.literal(0)),
      replace_with: did.optional(),
      max_total: num.optional(),
    },
    cart,
  ),
  view_cart: spec("Read current cart.", {}, cart),
  preview_order: spec(
    "Present receipt and ask for explicit yes. Above INR 2000 ask twice and pass second_confirmation only after second yes.",
    {},
    cart.extend({
      confirmation_id: str,
      expires_at: num,
      requires_second_confirmation: z.boolean(),
    }),
  ),
  place_order: spec(
    "Only after explicit user confirmation of preview. Single use.",
    {
      confirmation_id: str.length(64),
      second_confirmation: z.boolean().optional(),
    },
    order,
  ),
  track_order: spec(
    "Track your order, latest by default.",
    { order_id: str.optional() },
    order,
  ),
  cancel_order: spec("Cancel before dispatch.", { order_id: str }, order),
};
export function read(uid) {
  let row = sql("SELECT profile,cart,chat FROM users WHERE id=?").get(uid);
  return Object.fromEntries(
    Object.entries(row).map(([k, v]) => [k, JSON.parse(v)]),
  );
}
function compatible(d, p) {
  const a = new Set([
    ...p.allergens,
    ...(p.allergens.includes("nut") ? ["peanut", "tree_nut"] : []),
  ]);
  return (
    (p.diet === "nonveg" ||
      d.veg_type === "veg" ||
      (p.diet === "eggetarian" && d.veg_type === "egg")) &&
    (p.diet !== "jain" || d.jain_friendly) &&
    !d.allergens.some((x) => a.has(x)) &&
    !(a.has("egg") && d.veg_type === "egg") &&
    !(a.has("dairy") && /paneer|butter|rasmalai/i.test(d.name)) &&
    !(a.has("shellfish") && /crab|prawn/i.test(d.name)) &&
    !(a.has("peanut") && /peanut/i.test(d.name)) &&
    [...a].every((x) =>
      [
        "dairy",
        "tree_nut",
        "soy",
        "gluten",
        "shellfish",
        "egg",
        "peanut",
        "nut",
      ].includes(x),
    )
  );
}
function travel(r, p) {
  const [lat, lng] = p.lat == null ? centers[p.city] : [p.lat, p.lng],
    rad = Math.PI / 180;
  const h =
    Math.sin(((lat - r.lat) * rad) / 2) ** 2 +
    Math.cos(lat * rad) *
      Math.cos(r.lat * rad) *
      Math.sin(((lng - r.lng) * rad) / 2) ** 2;
  return Math.ceil((12742 * Math.asin(Math.sqrt(h)) * 60) / 30);
}
const byId = new Map(dishes.map((d) => [d.id, d])),
  match = (s, q) => s.toLowerCase().includes(q.toLowerCase());
function menu(r, p, f) {
  const travel_minutes = travel(r, p),
    q = f.query || "",
    user = {
      ...p,
      allergens: [...p.allergens, ...(f.exclude_allergens || [])],
    };
  const list = dishes
    .filter(
      (d) =>
        d.restaurant_id === r.id &&
        compatible(d, user) &&
        (!f.veg || d.veg_type === "veg") &&
        (!f.jain || (d.jain_friendly && d.veg_type === "veg")) &&
        d.price <= Math.min(p.budget, f.max_price ?? Infinity) &&
        d.prep_minutes + travel_minutes <= (f.max_eta ?? Infinity) &&
        d.spice_level >= (f.min_spice ?? 1) &&
        d.spice_level <= (f.max_spice ?? 5) &&
        (match(r.name, q) || match(d.name, q)),
    )
    .map((d) => ({ ...d, eta_minutes: d.prep_minutes + travel_minutes }))
    .sort((a, b) => b.rating - a.rating || a.price - b.price);
  return {
    ...r,
    travel_minutes,
    eta_minutes: list.length
      ? Math.min(...list.map((x) => x.eta_minutes))
      : null,
    dishes: list,
  };
}
function receipt(c, p) {
  let restaurant = "",
    total = 0,
    eta_minutes = 0;
  const items = Object.entries(c).map(([id, quantity]) => {
    const d = byId.get(id);
    check(
      d && compatible(d, p),
      "Dish unavailable under your diet or allergen settings.",
    );
    const r = restaurants.find((r) => r.id === d.restaurant_id);
    check(
      r.is_open && r.city === p.city,
      "Restaurant closed or outside your city.",
    );
    check(
      !restaurant || restaurant === r.name,
      "Choose one restaurant per cart.",
    );
    restaurant = r.name;
    total += d.price * quantity;
    const eta = d.prep_minutes + travel(r, p);
    eta_minutes = Math.max(eta_minutes, eta);
    return { ...d, quantity, eta_minutes: eta };
  });
  check(
    total <= p.budget,
    "Total ₹" +
      total +
      " exceeds your ₹" +
      p.budget +
      " budget." +
      (total > 2000
        ? " Orders above ₹2,000 also need double confirmation."
        : ""),
  );
  return { items, total, restaurant, eta_minutes, budget: p.budget };
}
export function status(o) {
  check(o, "No matching order.");
  return {
    order_id: o.id,
    placed_at: o.placed,
    cart: JSON.parse(o.receipt),
    status: o.cancelled
      ? "CANCELLED"
      : ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"][
          Math.min(4, Math.floor((Date.now() - o.placed) / 15000))
        ],
  };
}
export const history = (uid) =>
  sql("SELECT * FROM orders WHERE uid=? ORDER BY placed DESC LIMIT 10")
    .all(uid)
    .map(status);
export function invalidate(uid) {
  sql("DELETE FROM previews WHERE uid=?").run(uid);
  sql("UPDATE users SET chat='{}' WHERE id=?").run(uid);
}
function execute(uid, name, f) {
  const { profile: p, cart: c } = read(uid);
  if (name === "search_restaurants")
    return {
      restaurants: restaurants
        .filter(
          (r) =>
            r.city === p.city &&
            r.is_open &&
            (!f.city || match(r.city, f.city)) &&
            match(r.cuisine, f.cuisine || "") &&
            r.rating >= (f.min_rating ?? 0),
        )
        .map((r) => menu(r, p, f))
        .filter((r) => r.dishes.length)
        .sort((a, b) => b.rating - a.rating),
    };
  if (name === "get_menu") {
    let r = restaurants.find(
      (r) => r.id === f.restaurant_id && r.city === p.city,
    );
    check(r, "Restaurant outside your city.");
    return menu(r, p, f);
  }
  if (name === "track_order" || name === "cancel_order") {
    let o = f.order_id
      ? status(
          sql("SELECT * FROM orders WHERE uid=? AND id=?").get(uid, f.order_id),
        )
      : history(uid)[0];
    check(o, "No recent order.");
    if (name === "cancel_order") {
      check(
        ["PLACED", "ACCEPTED", "PREPARING"].includes(o.status),
        "Cannot cancel after dispatch or cancellation.",
      );
      sql("UPDATE orders SET cancelled=1 WHERE uid=? AND id=?").run(
        uid,
        o.order_id,
      );
      o.status = "CANCELLED";
    }
    return o;
  }
  if (name === "add_to_cart" || name === "update_cart") {
    const id = f.dish_id;
    if (name === "add_to_cart") c[id] = (c[id] || 0) + f.quantity;
    else {
      check(c[id], "Dish missing from cart.");
      delete c[id];
      if (f.quantity)
        c[f.replace_with || id] = (c[f.replace_with || id] || 0) + f.quantity;
    }
    const result = receipt(c, p);
    const limit = Math.min(
      f.max_total ?? Infinity,
      read(uid).chat.limit ?? Infinity,
    );
    check(result.total <= limit, "This exceeds your requested spending limit.");
    sql("UPDATE users SET cart=? WHERE id=?").run(JSON.stringify(c), uid);
    invalidate(uid);
    if (result.items.length && Number.isFinite(limit))
      sql("UPDATE users SET chat=? WHERE id=?").run(
        JSON.stringify({ limit }),
        uid,
      );
    return result;
  }
  const bill = receipt(c, p);
  if (name === "view_cart") return bill;
  check(bill.items.length, "Your cart is empty.");
  const snapshot = JSON.stringify([bill, p]);
  if (name === "preview_order") {
    const confirmation_id = secret(),
      expires_at = Date.now() + 300000;
    sql("INSERT OR REPLACE INTO previews VALUES(?,?,?,?)").run(
      uid,
      hash(confirmation_id),
      expires_at,
      snapshot,
    );
    return {
      ...bill,
      confirmation_id,
      expires_at,
      requires_second_confirmation: bill.total > 2000,
    };
  }
  const row = sql("SELECT * FROM previews WHERE uid=? AND hash=?").get(
    uid,
    hash(f.confirmation_id),
  );
  check(
    row && row.expires > Date.now() && row.snapshot === snapshot,
    "Invalid or expired confirmation. Preview again.",
  );
  check(
    bill.total <= 2000 || f.second_confirmation,
    "Ask again for a second confirmation above ₹2,000.",
  );
  const id = secret().slice(0, 16);
  sql("INSERT INTO orders(id,uid,placed,receipt) VALUES(?,?,?,?)").run(
    id,
    uid,
    Date.now(),
    JSON.stringify(bill),
  );
  invalidate(uid);
  sql("UPDATE users SET cart='{}' WHERE id=?").run(uid);
  return history(uid)[0];
}
export function invoke(uid, name, args = {}) {
  check(Object.hasOwn(specs, name), "Unknown tool.");
  const s = specs[name],
    f = s.input.parse(args);
  db.exec("BEGIN IMMEDIATE");
  try {
    let result = s.output.parse(execute(uid, name, f));
    db.exec("COMMIT");
    return result;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}
