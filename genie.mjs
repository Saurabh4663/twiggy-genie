import {
  read,
  sql,
  restaurants,
  history,
  invalidate,
  canonical,
} from "./commerce.mjs";
import dishes from "./data/dishes.json" with { type: "json" };
const names = [
  ...new Set(dishes.map((d) => d.name.split(" (")[0].toLowerCase())),
].sort((a, b) => b.length - a.length);
const numbers = { one: 1, two: 2, three: 3, four: 4, five: 5, do: 2, ek: 1 };
const quantity = (s) => numbers[s] || Number(s) || 1;
export function respond(uid, text, call) {
  const { profile: p, chat: s } = read(uid),
    t = text
      .toLowerCase()
      .replace(/[,](?=\d{3})/g, "")
      .replace(/biryanis/g, "biryani")
      .replace(/(?:teekha|tikha) nahi|kam (?:teekha|tikha)/g, "mild")
      .replace(/teekha|tikha/g, "spicy")
      .replace(
        /(?:peanut|dairy|milk|gluten|soy|egg)s? nahi/g,
        (x) => "no " + x.split(" ")[0],
      )
      .replace(/meetha/g, "dessert")
      .trim();
  const save = (state) =>
    sql("UPDATE users SET chat=? WHERE id=?").run(JSON.stringify(state), uid);
  function preview(filters = s.filters || {}, limit = s.limit) {
    const b = call("preview_order", {});
    save({
      id: b.confirmation_id,
      high: b.requires_second_confirmation,
      filters,
      limit,
      total: b.total,
    });
    return (
      b.restaurant +
      " · " +
      b.items
        .map((i) => i.quantity + " × " + i.name + " (₹" + i.price + " each)")
        .join(", ") +
      " · ₹" +
      b.total +
      " total · " +
      b.eta_minutes +
      " min to " +
      p.address +
      ", " +
      p.city +
      ". " +
      (b.requires_second_confirmation
        ? "Above ₹2,000. Two confirmations required. "
        : "") +
      "Place this order? Reply “yes”."
    );
  }
  if (/^(yes|haan|ha|confirm)[.! ]*$/.test(t)) {
    if (!s.id) return "Please preview your cart before confirming.";
    if (s.high && !s.twice) {
      save({ ...s, twice: true });
      return (
        "This costs ₹" +
        s.total +
        ", above ₹2,000. Are you sure? Reply “yes” again."
      );
    }
    const o = call("place_order", {
      confirmation_id: s.id,
      second_confirmation: !!s.twice,
    });
    return "Order #" + o.order_id + " placed. Watch its progress here.";
  }
  save({ filters: s.filters, limit: s.limit });
  if (/^(no|nope|nahi|stop|never mind)$/.test(t)) {
    invalidate(uid);
    return "Checkout stopped. Your cart is unchanged.";
  }
  if (/^(track|status|where is)/.test(t)) {
    const o = call("track_order", {});
    return "Order #" + o.order_id + " · " + o.status.replaceAll("_", " ");
  }
  if (/^cancel (my |the )?(last )?order$/.test(t)) {
    const o = call("track_order", {});
    call("cancel_order", { order_id: o.order_id });
    return "Cancelled order #" + o.order_id + ".";
  }
  const cart = call("view_cart", {});
  if (/^(preview|checkout|show cart|view cart|place order|order now)/.test(t))
    return preview();
  if (/^(clear|empty|remove all)/.test(t)) {
    invalidate(uid);
    for (const i of cart.items)
      call("update_cart", { dish_id: i.id, quantity: 0 });
    return "Cart cleared.";
  }
  const choice = t.match(
    /^(?:add |order |the |option |number )*(first|second|third|1|2|3)(?: one| please)?[.!]?$/,
  )?.[1];
  if (choice && s.choices) {
    const selected =
      s.choices[
        ({ first: 1, second: 2, third: 3 }[choice] || Number(choice)) - 1
      ];
    if (!selected) return "Which listed option would you like?";
    call("add_to_cart", {
      dish_id: selected,
      quantity: s.portions || 1,
      max_total: s.limit,
    });
    return preview();
  }
  const edit =
    /make (it|that)|change quantity|swap|replace|less spicy|remove|^double/.test(
      t,
    );
  const item =
    cart.items.find((i) =>
      i.name
        .toLowerCase()
        .split(" ")
        .some((w) => w.length > 3 && t.includes(w)),
    ) || (cart.items.length === 1 ? cart.items[0] : null);
  if (edit && !item) return "Which dish should I change?";
  const amount = t.match(
    /\b(?:make (?:it|that) |for |order |add |get |^)(\d+|two|three|one|four|five|ek|do)\b(?!\s*(?:min|rupee))/,
  )?.[1];
  let n = quantity(amount);
  if (edit && !/swap|replace|less spicy/.test(t)) {
    if (!amount && !/remove|double/.test(t))
      return "How many portions would you like?";
    const c = call("update_cart", {
      dish_id: item.id,
      quantity: t.includes("remove")
        ? 0
        : t.includes("double")
          ? item.quantity * 2
          : n,
      max_total: s.limit,
    });
    return c.items.length ? preview() : "Cart cleared.";
  }
  if (/usual|order again|reorder/.test(t)) {
    const last = history(uid).find((x) => x.status !== "CANCELLED");
    if (!last || cart.items.length)
      return "I need a previous order and an empty cart. What would you like instead?";
    for (const i of last.cart.items)
      call("add_to_cart", { dish_id: i.id, quantity: i.quantity });
    return preview({}, p.budget);
  }
  const cap =
    t.match(
      /(?:under|below|within|budget(?: of)?|up to|max|₹)\s*(?:rs\.?|₹)?\s*(\d+)/,
    )?.[1] || t.match(/(\d+)\s*(?:ke andar|se kam)/)?.[1];
  const limit = Math.min(
    p.budget,
    s.limit ?? Infinity,
    cap ? Number(cap) : Infinity,
  );
  const f = { ...s.filters };
  const avoid = [
    ...t.matchAll(
      /(?:no |without |allergic to |avoid |minus )?(tree[ _-]?nuts?|nuts?|peanuts?|dairy|milk|gluten|soy|egg|shellfish)(?:[- ]free)?\b/g,
    ),
  ]
    .filter((m) => m[0] !== m[1])
    .map((m) => canonical(m[1]));
  f.exclude_allergens = [
    ...new Set([...(f.exclude_allergens || []), ...avoid]),
  ];
  if (/\bjain\b/.test(t)) f.jain = true;
  if (/\b(veg|vegetarian)\b/.test(t) && !/non[- ]veg/.test(t)) f.veg = true;
  const eta = t.match(/(\d+)\s*min/)?.[1];
  if (eta) f.max_eta = Number(eta);
  if (/mild|less spicy|not spicy/.test(t)) {
    delete f.min_spice;
    f.max_spice = edit ? item.spice_level - 1 : 2;
  } else if (t.includes("spicy")) f.min_spice = 4;
  if (edit) n = item.quantity;
  const target = edit ? t.split(/ for | with | to /).at(-1) : t;
  const restaurant = restaurants.find((r) =>
    target.includes(r.name.toLowerCase()),
  );
  const food =
    names.find((x) => target.includes(x)) ||
    target.match(
      /\b(chicken biryani|paneer|chicken|biryani|dosa|pizza|burger|noodles|rice|idli|salad|prawn|fish|mutton|thali|chaat|brownie|vada|roll|paratha|egg|dal)\b/,
    )?.[0];
  const cuisine = restaurants.find((r) =>
    target.includes(r.cuisine.toLowerCase().replace(/s$/, "")),
  )?.cuisine;
  if (!restaurant && /from [a-z ]+ \d+/.test(t))
    return "I can’t find that restaurant. Could you check its name?";
  if (
    !edit &&
    !restaurant &&
    !food &&
    !cuisine &&
    !/spicy|mild|jain|lunch|dinner|breakfast|snack|suggest|recommend|khaana|khana/.test(
      t,
    )
  )
    return "What dish or cuisine are you in the mood for?";
  const remaining =
    limit - cart.total + (edit ? item.price * item.quantity : 0);
  const args = {
    ...f,
    query: food || restaurant?.name,
    cuisine,
    max_price: edit ? remaining / n : remaining,
  };
  let results = call("search_restaurants", args).restaurants;
  const owner = cart.items[0]?.restaurant_id;
  let options = results
    .filter(
      (r) =>
        (!restaurant || r.id === restaurant.id) && (!owner || owner === r.id),
    )
    .flatMap((r) => r.dishes)
    // Search also matches kitchen names. A dish request must match the item.
    .filter((d) => !food || d.name.toLowerCase().includes(food))
    .filter((d) => !edit || d.id !== item.id);
  const hour = Number(
    new Date().toLocaleString("en-GB", {
      timeZone: "Asia/Kolkata",
      hour: "2-digit",
    }),
  );
  const prefer = /light/.test(t)
    ? /salad|sprouts|idli|khichdi/i
    : /suggest|recommend/.test(t)
      ? hour < 11
        ? /dosa|idli|upma/i
        : hour < 17
          ? /rice|thali|biryani/i
          : /roll|dal|paneer/i
      : null;
  const score = (d) =>
    (prefer?.test(d.name) ? 3 : 0) + d.rating - d.price / 2000;
  options.sort((a, b) => score(b) - score(a));
  const pick = options.find((d) => d.price * n <= remaining);
  if (!pick) {
    if (
      !edit &&
      !cart.items.length &&
      (food || cuisine) &&
      !restaurant &&
      !options.length
    ) {
      const alternatives = call("search_restaurants", {
        ...f,
        max_price: remaining / n,
      }).restaurants;
      const other = alternatives
        .flatMap((r) => r.dishes)
        .sort((a, b) => score(b) - score(a))[0];
      if (other) {
        save({ filters: f, limit, choices: [other.id], portions: n });
        return (
          "I couldn’t find a compatible " +
          (food || cuisine) +
          " match in " +
          p.city +
          ". Nothing added. Would you like " +
          n +
          " × " +
          other.name +
          " for ₹" +
          other.price * n +
          " instead? Reply 1 to preview."
        );
      }
    }
    if (!options.length && n > 1)
      return (
        "No match for " +
        n +
        " portions in " +
        p.city +
        " within ₹" +
        limit +
        " (₹" +
        Math.floor(remaining / n) +
        " per portion). Orders above ₹2,000 require two confirmations. Would you like a different dish?"
      );
    if (options.length) {
      const cost = Math.min(...options.map((d) => d.price)) * n + cart.total;
      return (
        "That would cost at least ₹" +
        cost +
        ", over your ₹" +
        limit +
        " limit. " +
        (cost > 2000 ? "Above ₹2,000 I must ask twice. " : "") +
        "Would you like fewer portions?"
      );
    }
    return "I couldn’t find a match within your location, cart and dietary limits. Nothing added. Would you like a different dish?";
  }
  if (/^(show|find|list|suggest|recommend|what)/.test(t)) {
    const choices = options
      .filter((d, i, a) => a.findIndex((x) => x.name === d.name) === i)
      .slice(0, 3);
    save({ filters: f, limit, choices: choices.map((d) => d.id) });
    return (
      choices
        .map(
          (d, i) =>
            i +
            1 +
            ". " +
            d.name +
            " · ₹" +
            d.price +
            " · " +
            d.eta_minutes +
            " min",
        )
        .join("\n") + "\nWhich number would you like?"
    );
  }
  if (edit)
    call("update_cart", {
      dish_id: item.id,
      quantity: n,
      replace_with: pick.id,
      max_total: limit,
    });
  else call("add_to_cart", { dish_id: pick.id, quantity: n, max_total: limit });
  return preview(f, limit);
}
