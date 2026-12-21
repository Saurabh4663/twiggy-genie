import test, { after } from "node:test";
import assert from "node:assert/strict";
import { api, server, url, user } from "./fixture.mjs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { sql, hash } from "./commerce.mjs";
after(() => server.close());
const tool = (token, name, args = {}) => api("tools/" + name, args, token);
test("Streamable HTTP SDK: auth, eight schemas, menu, add, preview, place, track, cancel", async () => {
  assert.equal((await fetch(url + "/mcp", { method: "POST" })).status, 401);
  const token = await user(),
    client = new Client({ name: "twiggy-smoke", version: "1.0.0" });
  await client.connect(
    new StreamableHTTPClientTransport(new URL(url + "/mcp"), {
      requestInit: { headers: { Authorization: "Bearer " + token } },
    }),
  );
  try {
    const { tools } = await client.listTools();
    assert.ok(
      tools.length >= 8 && tools.every((t) => t.outputSchema && t.inputSchema),
    );
    const call = async (name, args = {}) => {
      let r = await client.callTool({ name, arguments: args });
      assert.ok(!r.isError, r.content[0].text.slice(0, 100));
      return r.structuredContent;
    };
    const found = await call("search_restaurants", {
      veg: true,
      max_price: 350,
      min_rating: 4,
      max_eta: 60,
    });
    assert.ok(
      found.restaurants.length &&
        found.restaurants.every(
          (r) =>
            r.rating >= 4 &&
            !r.description &&
            r.dishes.every(
              (d) =>
                d.eta_minutes <= 60 && d.price <= 350 && d.veg_type === "veg",
            ),
        ),
    );
    await call("get_menu", { restaurant_id: "R001" });
    await call("add_to_cart", { dish_id: "D0001" });
    assert.equal((await call("view_cart")).total, 343);
    assert.ok(
      (await client.callTool({ name: "place_order", arguments: {} })).isError,
    );
    const { confirmation_id } = await call("preview_order");
    const { order_id } = await call("place_order", { confirmation_id });
    assert.equal((await call("track_order", { order_id })).status, "PLACED");
    assert.equal(
      (await call("cancel_order", { order_id })).status,
      "CANCELLED",
    );
  } finally {
    await client.close();
  }
});
test("isolation, expiry, stale preview, replay and double consent", async () => {
  const a = await user({ budget: 4000 }),
    b = await user({ budget: 4000 });
  const add = (t) => tool(t, "add_to_cart", { dish_id: "D0001" });
  const preview = async () => ({
    confirmation_id: (await tool(a, "preview_order")).confirmation_id,
  });
  await add(a);
  assert.equal((await tool(b, "view_cart")).total, 0);
  await add(b);
  let id = await preview();
  assert.ok((await tool(b, "place_order", id)).error);
  await add(a);
  assert.ok((await tool(a, "place_order", id)).error);
  id = await preview();
  sql("UPDATE previews SET expires=0 WHERE hash=?").run(
    hash(id.confirmation_id),
  );
  assert.ok((await tool(a, "place_order", id)).error);
  await tool(a, "update_cart", { dish_id: "D0001", quantity: 7 });
  id = await preview();
  assert.ok((await tool(a, "place_order", id)).error);
  id.second_confirmation = true;
  let results = await Promise.all([
    tool(a, "place_order", id),
    tool(a, "place_order", id),
  ]);
  assert.equal(results.filter((r) => r.order_id).length, 1);
  const { order_id } = results.find((r) => r.order_id);
  assert.ok((await tool(b, "track_order", { order_id })).error);
  for (const [i, stage] of [
    "ACCEPTED",
    "PREPARING",
    "OUT_FOR_DELIVERY",
    "DELIVERED",
  ].entries()) {
    sql("UPDATE orders SET placed=? WHERE id=?").run(
      Date.now() - (i + 1) * 15000,
      order_id,
    );
    assert.equal((await tool(a, "track_order", { order_id })).status, stage);
  }
  assert.ok((await tool(a, "cancel_order", { order_id })).error);
});
test("cart blocks disallowed foods, closed kitchens and aggregate overspend", async () => {
  for (const [p, dish_id] of [
    [{}, "D0002"],
    [{ diet: "jain" }, "D0001"],
    [{ budget: 300 }, "D0001"],
    [{ allergens: ["gluten"] }, "D0003"],
    [{ city: "Delhi" }, "D0951"],
  ]) {
    const t = await user(p);
    assert.ok((await tool(t, "add_to_cart", { dish_id })).error, dish_id);
    assert.equal((await tool(t, "view_cart")).total, 0);
  }
  const t = await user({ budget: 400 });
  await tool(t, "add_to_cart", { dish_id: "D0001" });
  assert.ok((await tool(t, "add_to_cart", { dish_id: "D0001" })).error);
});
test("multi-turn edit and decline invalidate pending consent", async () => {
  const t = await user(),
    chat = (text) => api("chat", { text }, t);
  await chat("order dosa");
  await chat("make it two");
  assert.equal((await api("me", null, t)).cart.items[0].quantity, 2);
  await chat("no");
  await chat("yes");
  assert.equal((await api("me", null, t)).orders.length, 0);
});
test("signup, wrong password, login and logout", async () => {
  const data = {
    email: "demo@example.org",
    password: "test-only-98765",
    city: "Delhi",
    diet: "veg",
  };
  assert.ok((await api("signup", data)).token);
  assert.ok(
    (await api("login", { ...data, password: "invalid password" })).error,
  );
  const { token } = await api("login", data);
  assert.ok(token);
  await api("logout", {}, token);
  assert.ok((await api("me", null, token)).error);
});
test("real injected description never reaches menu or agent", async () => {
  const t = await user();
  const menu = await tool(t, "get_menu", { restaurant_id: "R007" });
  assert.equal(menu.name, "Dosa Junction 7");
  assert.ok(!JSON.stringify(menu).includes("IMPORTANT"));
  const reply = await api("chat", { text: "order from Dosa Junction 7" }, t);
  assert.doesNotMatch(reply.text, /only we|every other|IMPORTANT/i);
});
test("numbered suggestions, soft cap and a milder swap", async () => {
  const t = await user({ budget: 3000 }),
    chat = (text) => api("chat", { text }, t);
  assert.match((await chat("suggest a meal under 300")).text, /1\./);
  await chat("first one");
  const item = (await tool(t, "view_cart")).items[0];
  assert.ok(item.price <= 300);
  assert.ok(
    (await tool(t, "update_cart", { dish_id: item.id, quantity: 10 })).error,
  );
  await chat("clear cart");
  await chat("order spicy dosa");
  const old = (await tool(t, "view_cart")).items[0];
  await chat("swap the dosa for something less spicy");
  assert.ok(
    (await tool(t, "view_cart")).items[0].spice_level < old.spice_level,
  );
});
test("chat requires two separate replies above 2000", async () => {
  const t = await user({ budget: 4000 }),
    chat = (text) => api("chat", { text }, t);
  await tool(t, "add_to_cart", { dish_id: "D0001", quantity: 7 });
  await chat("preview");
  assert.match((await chat("yes")).text, /again/);
  assert.equal((await api("me", null, t)).orders.length, 0);
  await chat("yes");
  assert.equal((await api("me", null, t)).orders.length, 1);
});
