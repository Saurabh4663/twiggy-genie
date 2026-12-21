const $ = (id) => document.getElementById(id);
let token = sessionStorage.token,
  voice = false,
  busy = false,
  lastStatus = "",
  stream,
  menus = [];
function el(parent, tag, text, cls = "") {
  const node = document.createElement(tag);
  node.className = cls;
  node.textContent = text;
  parent.append(node);
  return node;
}
function button(parent, text, action) {
  const b = el(parent, "button", text);
  b.onclick = action;
  return b;
}
async function api(path, body, method = body ? "POST" : "GET") {
  const r = await fetch("/api/" + path, {
    method,
    headers: {
      authorization: "Bearer " + token,
      "Content-Type": "application/json",
    },
    body: body && JSON.stringify(body),
  });
  if (r.status === 401) {
    sessionStorage.removeItem("token");
    location.reload();
    throw Error("Session expired");
  }
  if (r.ok && ["events", "chat"].includes(path)) return r;
  const data = await r.json();
  if (!r.ok) throw Error(data.error || "Please try again.");
  return data;
}
function say(text, cls = "bubble") {
  $("welcome").hidden = true;
  const n = el($("messages"), "div", text, cls);
  bottom();
  return n;
}
function bottom() {
  $("scroll").scrollTop = $("scroll").scrollHeight;
}
async function lines(response, cb) {
  let buffer = "";
  for await (const part of response.body.pipeThrough(new TextDecoderStream())) {
    const rows = (buffer + part).split("\n");
    buffer = rows.pop();
    for (const line of rows)
      if (line && line[0] !== ":") cb(JSON.parse(line.replace(/^data: /, "")));
  }
}
function track(orders) {
  if (!orders.length) return;
  const o = orders[0],
    status = o.status.replaceAll("_", " "),
    msg = "#" + o.order_id + " · " + status;
  if (msg === lastStatus) return;
  if (lastStatus) say(msg, "trace");
  lastStatus = msg;
  $("tracking").textContent =
    msg + "\n₹" + o.cart.total + " · " + o.cart.restaurant;
  if (["PLACED", "ACCEPTED", "PREPARING"].includes(o.status))
    button($("tracking"), "Cancel order", () => chat("cancel my order"));
}
async function events() {
  try {
    await lines(await api("events"), track);
  } catch {
  } finally {
    setTimeout(events, 2500);
  }
}
async function refresh() {
  const { cart: c, profile: p, orders } = await api("me");
  $("basket").replaceChildren();
  if (c.items.length) {
    el($("basket"), "b", c.restaurant + " · " + c.eta_minutes + " min");
    for (const d of c.items) {
      el($("basket"), "p", d.name + " · ₹" + d.price);
      el(
        $("basket"),
        "small",
        d.veg_type +
          " · Spice " +
          d.spice_level +
          "/5 · " +
          (d.allergens.join(", ") || "No allergens listed"),
      );
      const row = el($("basket"), "div", "", "row");
      for (const change of [-1, 1]) {
        if (change === 1) el(row, "b", d.quantity);
        button(row, change === 1 ? "+" : "−", () =>
          mutate("update_cart", {
            dish_id: d.id,
            quantity: d.quantity + change,
          }),
        );
      }
    }
  }
  $("preview").disabled = !c.items.length;
  $("clear").hidden = !c.items.length;
  $("total").textContent = "₹" + c.total;
  $("account").textContent = "⌖ " + p.city + " · Profile";
  $("preferences").textContent =
    p.address +
    "\n" +
    p.diet +
    " · ₹" +
    p.budget +
    " limit\n" +
    (p.allergens.length
      ? "Avoid " + p.allergens.join(", ")
      : "No allergies saved");
  for (const [k, v] of Object.entries(p)) $("profile").elements[k].value = v;
  track(orders);
}
async function mutate(name, data) {
  if (busy) return;
  document.querySelector(".consent")?.remove();
  try {
    await api("tools/" + name, data);
    $("catalog").close();
    await refresh();
    say("Cart updated. Review your order before confirming.", "trace");
  } catch (e) {
    $("catalog").close();
    say(e.message);
  }
}
async function chat(text) {
  if (busy || !text.trim()) return;
  busy = true;
  document.querySelector(".consent")?.remove();
  $("prompt").value = "";
  say(text, "bubble mine");
  const trace = say("", "trace"),
    reply = say(""),
    tools = [];
  try {
    await lines(await api("chat", { text }), (e) => {
      if (e.tool) {
        tools.push(e.tool);
        trace.textContent = tools.join(" → ");
      } else reply.textContent += e.chunk;
      bottom();
    });
    if (reply.textContent.includes("Reply “yes”")) {
      const row = say("", "trace consent");
      for (const answer of ["Yes", "No"])
        button(row, answer, () => {
          row.remove();
          chat(answer);
        });
      bottom();
    }
    if (voice)
      speechSynthesis.speak(new SpeechSynthesisUtterance(reply.textContent));
    await refresh();
  } catch (e) {
    reply.textContent = e.message;
  } finally {
    busy = false;
  }
}
$("composer").onsubmit = (e) => {
  e.preventDefault();
  chat($("prompt").value);
};
document
  .querySelectorAll(".suggest button")
  .forEach((b) => (b.onclick = () => chat(b.textContent)));
$("preview").onclick = () => chat("preview");
$("clear").onclick = () => chat("clear cart");
$("account").onclick = () => $("settings").showModal();
document
  .querySelectorAll(".close")
  .forEach((b) => (b.onclick = () => b.parentElement.close()));
$("profile").onsubmit = async (e) => {
  e.preventDefault();
  const p = Object.fromEntries(new FormData(e.target)),
    action = e.submitter.value;
  p.budget = Number(p.budget);
  p.allergens = p.allergens
    .split(",")
    .map((x) => x.trim())
    .filter(Boolean);
  p.address ||= "City centre";
  for (const k of ["lat", "lng"])
    if (p[k]) p[k] = Number(p[k]);
    else delete p[k];
  try {
    if (action) {
      sessionStorage.token = (await api(action, p)).token;
      location.reload();
      return;
    }
    delete p.email;
    delete p.password;
    await api("profile", p, "PUT");
    $("settings").close();
    await refresh();
    say("Preferences saved. I cleared your cart to apply the changes.");
  } catch (e) {
    $("error").textContent = e.message;
  }
};
$("logout").onclick = async () => {
  await api("logout", {});
  sessionStorage.removeItem("token");
  location.reload();
};
$("browse").onclick = async () => {
  menus = (await api("tools/search_restaurants", {})).restaurants;
  $("filter").value = "";
  renderMenus();
  $("catalog").showModal();
};
function renderMenus() {
  $("menus").replaceChildren();
  for (const r of menus) {
    const list = r.dishes.filter((d) =>
      (r.name + " " + r.cuisine + " " + d.name)
        .toLowerCase()
        .includes($("filter").value.toLowerCase()),
    );
    if (!list.length) continue;
    const group = el($("menus"), "details", "");
    el(group, "summary", r.name + " · ★ " + r.rating + " · " + r.cuisine);
    for (const d of list) {
      button(group, "+ " + d.name + " · ₹" + d.price, () =>
        mutate("add_to_cart", { dish_id: d.id }),
      );
      el(
        group,
        "div",
        d.veg_type +
          " · " +
          d.eta_minutes +
          " min · " +
          (d.allergens.join(", ") || "No allergens listed"),
        "trace",
      );
    }
  }
  if (!$("menus").childElementCount)
    $("menus").textContent = "No compatible dishes.";
}
$("filter").oninput = renderMenus;
const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
$("mic").hidden = !Recognition;
$("mic").onclick = () => {
  const r = new Recognition();
  r.lang = "en-IN";
  r.onresult = (e) => {
    $("prompt").value = e.results[0][0].transcript;
    $("prompt").focus();
  };
  r.onerror = () => say("Voice unavailable. Type your request instead.");
  r.start();
};
$("sound").hidden = !window.speechSynthesis;
$("sound").onclick = () => {
  voice = !voice;
  $("sound").textContent = voice ? "Voice on" : "Voice off";
  if (!voice) speechSynthesis.cancel();
};
async function start() {
  if (!token)
    token = sessionStorage.token = (
      await api("eval/token", {
        city: "Bengaluru",
        diet: "veg",
        allergens: [],
        budget: 500,
      })
    ).token;
  await refresh();
  events();
}
start().catch((e) => say(e.message));
