import express from "express";
import { rateLimit } from "express-rate-limit";
import { promisify } from "node:util";
import { scrypt, timingSafeEqual } from "node:crypto";
import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import {
  sql,
  secret,
  hash,
  profile,
  check,
  read,
  history,
  Rule,
  specs,
  invoke,
  invalidate,
} from "./commerce.mjs";
import { respond } from "./genie.mjs";
const app = express(),
  derive = promisify(scrypt);
app.disable("x-powered-by");
if (process.env.RENDER) app.set("trust proxy", 1);
app.use((req, res, next) => {
  res.set(
    "Content-Security-Policy",
    "default-src 'self'; object-src 'none'; frame-ancestors 'none'; base-uri 'none'",
  );
  res.set("X-Content-Type-Options", "nosniff");
  if (
    req.headers.origin &&
    req.headers.origin !== "https://" + req.headers.host &&
    req.headers.origin !== "http://" + req.headers.host
  )
    return res.sendStatus(403);
  next();
});
app.use(express.static("public"), express.json({ limit: "32kb" }));
app.get("/health", (_, res) => res.json({ ok: true }));
app.use((req, res, next) => {
  res.set("Cache-Control", "no-store");
  next();
});
app.post(
  ["/api/eval/token", "/api/signup", "/api/login"],
  rateLimit({
    windowMs: 60000,
    limit: process.env.DB_PATH === ":memory:" ? 500 : 60,
  }),
  async (req, res) => {
    let uid;
    if (req.path === "/api/eval/token")
      uid = sql("INSERT INTO users(profile) VALUES(?)").run(
        JSON.stringify(profile.parse(req.body)),
      ).lastInsertRowid;
    else {
      let { email, password } = z
        .object({
          email: z.email().toLowerCase(),
          password: z.string().min(10).max(128),
        })
        .parse(req.body);
      const row = sql("SELECT * FROM users WHERE email=?").get(email);
      const salt = row?.password.split(".")[0] || secret(),
        key = await derive(password, salt, 64);
      if (req.path === "/api/signup") {
        uid = sql(
          "INSERT OR IGNORE INTO users(email,password,profile) VALUES(?,?,?)",
        ).run(
          email,
          salt + "." + key.toString("hex"),
          JSON.stringify(profile.parse(req.body)),
        ).changes
          ? sql("SELECT id FROM users WHERE email=?").get(email).id
          : null;
        check(uid, "Email already registered.");
      } else {
        check(
          row &&
            timingSafeEqual(
              key,
              Buffer.from(row.password.split(".")[1], "hex"),
            ),
          "Invalid login.",
        );
        uid = row.id;
      }
    }
    const token = secret();
    sql("INSERT INTO sessions VALUES(?,?,?)").run(
      hash(token),
      uid,
      Date.now() + 86400000,
    );
    res.json({ token });
  },
);
app.use((req, res, next) => {
  const token = req.headers.authorization?.match(
    /^Bearer ([a-f0-9]{64})$/i,
  )?.[1];
  const session =
    token &&
    sql("SELECT uid FROM sessions WHERE hash=? AND expires>?").get(
      hash(token),
      Date.now(),
    );
  if (!session)
    return res
      .status(401)
      .set("WWW-Authenticate", "Bearer")
      .json({ error: "Sign in again." });
  req.uid = session.uid;
  req.sessionHash = hash(token);
  next();
});
app.post("/api/logout", (req, res) => {
  sql("DELETE FROM sessions WHERE hash=?").run(req.sessionHash);
  res.json({ ok: true });
});
app.get("/api/me", (req, res) =>
  res.json({
    profile: read(req.uid).profile,
    cart: invoke(req.uid, "view_cart"),
    orders: history(req.uid),
  }),
);
app.put("/api/profile", (req, res) => {
  let p = profile.parse(req.body);
  sql("UPDATE users SET profile=?,cart='{}' WHERE id=?").run(
    JSON.stringify(p),
    req.uid,
  );
  invalidate(req.uid);
  res.json(p);
});
app.post("/api/tools/:name", (req, res) =>
  res.json(invoke(req.uid, req.params.name, req.body)),
);
const message = (e) =>
  e instanceof Rule
    ? e.message
    : e instanceof z.ZodError
      ? "Invalid " +
        e.issues.map((i) => i.path.join(".") || "input").join(", ") +
        "."
      : "Unexpected server error.";
app.post("/mcp", async (req, res) => {
  const server = new McpServer({ name: "twiggy-genie", version: "1.0.0" });
  for (const [name, { description, input, output }] of Object.entries(specs)) {
    server.registerTool(
      name,
      { description, inputSchema: input, outputSchema: output },
      (args) => {
        try {
          const data = invoke(req.uid, name, args);
          return {
            structuredContent: data,
            content: [{ type: "text", text: JSON.stringify(data) }],
          };
        } catch (e) {
          return {
            isError: true,
            content: [{ type: "text", text: message(e) }],
          };
        }
      },
    );
  }
  const transport = new StreamableHTTPServerTransport({
    sessionIdGenerator: undefined,
    enableJsonResponse: true,
  });
  res.on("close", () => server.close());
  await server.connect(transport);
  await transport.handleRequest(req, res, req.body);
});
app.all("/mcp", (_, res) => res.set("Allow", "POST").sendStatus(405));
app.get("/api/events", (req, res) => {
  res.set("Content-Type", "text/event-stream");
  res.flushHeaders();
  let last = "";
  const timer = setInterval(() => {
    const orders = JSON.stringify(history(req.uid));
    if (last !== orders) res.write("data: " + orders + "\n\n");
    else res.write(": ping\n\n");
    last = orders;
  }, 2000);
  const stop = setTimeout(() => res.end(), 120000);
  res.on("close", () => {
    clearTimeout(stop);
    clearInterval(timer);
  });
});
app.post("/api/chat", async (req, res) => {
  const text = z.string().trim().min(1).max(600).parse(req.body.text);
  res.set("Content-Type", "application/x-ndjson");
  const send = (x) => res.write(JSON.stringify(x) + "\n");
  let answer;
  try {
    answer = respond(req.uid, text, (tool, args) => {
      send({ tool });
      return invoke(req.uid, tool, args);
    });
  } catch (e) {
    answer = message(e);
  }
  for (const chunk of answer.match(/.{1,18}/gs)) {
    send({ chunk });
    if (process.env.DB_PATH !== ":memory:")
      await new Promise((r) => setTimeout(r, 25));
  }
  res.end();
});
app.use((e, req, res, next) => {
  if (!(e instanceof Rule || e instanceof z.ZodError || e.status === 400))
    console.error(e.message);
  res.status(e.status === 413 ? 413 : 400).json({ error: message(e) });
});
export const server = app.listen(
  Number(process.env.PORT ?? 3000),
  process.env.HOST || "127.0.0.1",
  () => console.log("Twiggy listening on " + server.address().port),
);
