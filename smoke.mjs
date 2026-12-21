import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import assert from "node:assert/strict";
const base = process.argv[2] || "http://127.0.0.1:3000";
const response = await fetch(new URL("/api/eval/token", base), {
  method: "POST",
  headers: { "Content-Type": "application/json" },
  body: JSON.stringify({
    diet: "veg",
    city: "Bengaluru",
    budget: 500,
    allergens: ["peanut"],
  }),
});
assert.equal(response.status, 200);
const { token } = await response.json();
const c = new Client({ name: "twiggy-check", version: "1.0.0" });
await c.connect(
  new StreamableHTTPClientTransport(new URL("/mcp", base), {
    requestInit: { headers: { Authorization: "Bearer " + token } },
  }),
);
try {
  console.log((await c.listTools()).tools.map((t) => t.name));
  async function call(name, args = {}) {
    const r = await c.callTool({ name, arguments: args });
    assert.ok(!r.isError, r.content[0].text.slice(0, 90));
    return r.structuredContent;
  }
  const r = await call("search_restaurants", {
    query: "Dosa",
    max_price: 300,
    max_eta: 30,
    min_spice: 4,
  });
  const menu = await call("get_menu", { restaurant_id: r.restaurants[0].id });
  const d = r.restaurants[0].dishes[0];
  assert.ok(menu.dishes.some((x) => x.id === d.id));
  await call("add_to_cart", { dish_id: d.id });
  assert.equal((await call("view_cart")).total, d.price);
  assert.ok(
    (
      await c.callTool({
        name: "place_order",
        arguments: { confirmation_id: "0".repeat(64) },
      })
    ).isError,
  );
  const preview = await call("preview_order");
  console.log("Confirmed simulated checkout", d.name, preview.total);
  const { order_id } = await call("place_order", {
    confirmation_id: preview.confirmation_id,
  });
  console.log((await call("track_order", { order_id })).status);
  assert.equal((await call("cancel_order", { order_id })).status, "CANCELLED");
  console.log("Cancelled test order. SDK smoke passed.");
} finally {
  await c.close();
}
