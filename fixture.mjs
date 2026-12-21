import { once } from "node:events";
process.env.PORT = "0";
process.env.DB_PATH = ":memory:";
export const { server } = await import("./server.mjs");
if (!server.listening) await once(server, "listening");
export const url = "http://127.0.0.1:" + server.address().port;
export async function api(path, body, token) {
  const res = await fetch(url + "/api/" + path, {
    method: body ? "POST" : "GET",
    headers: {
      "content-type": "application/json",
      authorization: "Bearer " + token,
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  if (path === "chat" && res.ok) {
    const events = (await res.text())
      .trim()
      .split("\n")
      .map((x) => JSON.parse(x));
    return {
      text: events.map((x) => x.chunk).join(""),
      tools: events.map((x) => x.tool).filter(Boolean),
    };
  }
  return res.json();
}
export async function user(profile = {}) {
  return (
    await api("eval/token", { city: "Bengaluru", diet: "veg", ...profile })
  ).token;
}
