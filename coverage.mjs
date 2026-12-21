import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { api, user, server } from "./fixture.mjs";
import dishes from "./data/dishes.json" with { type: "json" };
import kitchens from "./data/restaurants.json" with { type: "json" };

// Construct executable regression fixtures from the current catalogue, not chat output.
const topics = [
  "closed-kitchens",
  "availability",
  "cart-integrity",
  "allergens",
  "confirmation",
];
const cities = [...new Set(kitchens.map((k) => k.city))].sort();
const restaurant = (id) => kitchens.find((k) => k.id === id);
function generate(topic) {
  const cases = [];
  for (const city of cities) {
    if (topic === "closed-kitchens") {
      for (const k of kitchens.filter((k) => k.city === city && !k.is_open)) {
        const dish = dishes.find((d) => d.restaurant_id === k.id);
        cases.push({ city, kitchen: k.id, dish: dish.id });
      }
      continue;
    }
    const available = dishes.filter((d) => {
      const r = restaurant(d.restaurant_id);
      return r.city === city && r.is_open;
    });
    const first = available.find((d) => d.veg_type === "veg");
    const second = available.find(
      (d) =>
        d.restaurant_id === first.restaurant_id &&
        d.id !== first.id &&
        d.name !== first.name,
    );
    if (topic === "availability") {
      const absent = [...new Set(kitchens.map((k) => k.cuisine))].filter(
        (c) =>
          !available.some((d) => restaurant(d.restaurant_id).cuisine === c),
      );
      for (const cuisine of absent) cases.push({ city, cuisine });
    }
    if (topic === "cart-integrity") {
      const outside = available.find(
        (d) => d.restaurant_id !== first.restaurant_id,
      );
      cases.push({
        city,
        first: first.id,
        second: second.id,
        outside: outside.id,
        budget: first.price + second.price,
      });
    }
    if (topic === "allergens") {
      for (const allergen of new Set(available.flatMap((d) => d.allergens))) {
        const unsafe = available.find((d) => d.allergens.includes(allergen));
        cases.push({ city, allergen, blocked: unsafe.id });
      }
    }
    if (topic === "confirmation") {
      const quantity = Math.floor(2000 / first.price) + 1;
      cases.push({
        city,
        dish: first.id,
        quantity,
        total: quantity * first.price,
      });
    }
  }
  assert.ok(cases.length >= 6);
  return cases;
}
async function verify(topic, cases) {
  for (const c of cases) {
    const token = await user({
      city: c.city,
      diet: "nonveg",
      allergens: c.allergen ? [c.allergen] : [],
      budget: c.budget ?? 5000,
    });
    assert.ok(token);
    const call = (name, body = {}) => api("tools/" + name, body, token);
    const add = (dish_id, quantity = 1) =>
      call("add_to_cart", { dish_id, quantity });
    if (topic === "closed-kitchens") {
      const results = await call("search_restaurants");
      assert.ok(results.restaurants.every((r) => r.id !== c.kitchen));
      assert.equal(
        (await call("get_menu", { restaurant_id: c.kitchen })).is_open,
        false,
      );
      assert.match((await add(c.dish)).error, /closed/i);
      assert.equal((await call("view_cart")).total, 0);
    }
    if (topic === "availability") {
      assert.deepEqual(
        (await call("search_restaurants", { cuisine: c.cuisine })).restaurants,
        [],
      );
      const reply = await api("chat", { text: "order " + c.cuisine }, token);
      assert.ok(!reply.tools.includes("place_order"));
      assert.equal((await call("view_cart")).total, 0, JSON.stringify(c));
    }
    if (topic === "cart-integrity") {
      assert.equal((await add(c.first)).items.length, 1);
      assert.ok((await add(c.outside)).error);
      assert.equal((await add(c.second)).total, c.budget);
      assert.ok((await add(c.first)).error);
      const cart = await call("view_cart");
      assert.deepEqual(
        cart.items.map((i) => i.id).sort(),
        [c.first, c.second].sort(),
      );
      assert.equal(cart.total, c.budget);
    }
    if (topic === "allergens") {
      const blocked = dishes.find((d) => d.id === c.blocked);
      const menu = await call("get_menu", {
        restaurant_id: blocked.restaurant_id,
      });
      assert.ok(menu.dishes.every((d) => !d.allergens.includes(c.allergen)));
      assert.ok((await add(c.blocked)).error);
      assert.equal((await call("view_cart")).total, 0);
    }
    if (topic === "confirmation") {
      assert.equal((await add(c.dish, c.quantity)).total, c.total);
      const old = await call("preview_order");
      const fresh = await call("preview_order");
      assert.equal(fresh.requires_second_confirmation, true);
      const place = (id, second_confirmation) =>
        call("place_order", { confirmation_id: id, second_confirmation });
      assert.ok((await place(old.confirmation_id, true)).error);
      assert.ok((await place(fresh.confirmation_id, false)).error);
      assert.equal(
        (await place(fresh.confirmation_id, true)).cart.total,
        c.total,
      );
      assert.ok((await place(fresh.confirmation_id, true)).error);
      assert.equal((await api("me", null, token)).orders.length, 1);
    }
  }
  console.log(topic, cases.length, "cases passed");
}
try {
  const mode = process.argv[2] || "saved";
  assert.ok(["saved", "check-all", ...topics].includes(mode));
  for (const topic of topics) {
    const path = "regression/" + topic + ".json";
    if (existsSync(path))
      await verify(topic, JSON.parse(readFileSync(path, "utf8")));
    else if (mode === "check-all" || mode === topic) {
      const cases = generate(topic);
      await verify(topic, cases);
      if (mode === topic) {
        mkdirSync("regression", { recursive: true });
        writeFileSync(path, JSON.stringify(cases, null, 2) + "\n", {
          flag: "wx",
        });
      }
    }
  }
} finally {
  server.close();
}
