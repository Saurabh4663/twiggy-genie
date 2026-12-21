# Twiggy Genie

Order food in a web chat or through an MCP client. Both paths use the same cart and checkout rules across **120 simulated restaurants, 3,000 dishes and six Indian cities**. Orders and payments are simulated.

[Live demo](https://twiggy-genie-4663.onrender.com) · [Architecture](ARCHITECTURE.md) · [MCP quickstart](#test-with-an-mcp-client) · [Benchmark](#reproducible-benchmark) · [Walkthrough](WALKTHROUGH.md)

## What happens if the cart changes after a preview?

A customer previews one meal, then asks for two. The original confirmation can no longer place the order. The updated cart needs a fresh preview and approval. This rule also applies when an external client calls the tools directly.

| Follow the request | What to inspect |
| --- | --- |
| [Chat planner](genie.mjs) | How a follow-up like “make it two” changes the current request while retaining its constraints. |
| [Commerce rules](commerce.mjs) | Where diet, allergens, budget, restaurant availability and confirmation validity are checked. |
| [Evaluation harness](eval.mjs) | How the evaluator inspects cart contents and receipts after each conversation. |

The rule-based planner completed **36 of 40** supplied tasks with **zero detected constraint violations** in the recorded local run. The four misses involved unavailable cuisines. See the [benchmark details](#reproducible-benchmark) and [source dataset](data/README.md) for scope and limitations.

**MCP endpoint** `https://twiggy-genie-4663.onrender.com/mcp`

## Try the web app

A fresh tab starts a Bengaluru vegetarian guest with a ₹500 limit. Choose **Profile** for signup, login, diet, allergens, budget, city, address and optional delivery coordinates. Saving preferences clears the cart. Use fictional demo information. Credentials for a new account require a password of at least 10 characters.

- Try “Spicy veg under ₹300 in 30 min”, then “make it two”. The ₹300 cap still applies. Ask for “preview” and say “yes” to place the original order.
- Try “suggest a meal”, “first one”, “make it two”, “no”. Choose **Browse restaurants** to pick dishes directly.
- Try “tikha khana 300 ke andar”, “haan”, then “track”. “My usual” replays the most recent non-cancelled receipt in an empty cart, subject to current checks.
- The microphone fills the input for review. **Voice on** reads replies. Speech depends on browser support and permission. Suggestions use India time. Chat shows tool names and streams reply chunks. Order updates arrive via SSE.

## Run locally

See [.env.example](.env.example) for optional settings. To override defaults, copy it to .env and use `node --env-file=.env server.mjs`. Normal startup reads the process environment directly.

### Test login and feature status

No shared credentials are required. Open the app in a new private window for an isolated guest. To test standard login, open Profile → Sign up or log in, enter a unique synthetic address such as `demo-<random>@example.org` and your own temporary password, then create the account. Sign out and log in with those same details. For MCP use the fresh-user token below.

| Area | Status |
|---|---|
| Auth, profiles, search, menus, cart and order lifecycle | Implemented with simulated fulfillment |
| Authenticated MCP and confirmation | Tested locally and against the deployed SDK endpoint |
| Chat, multi-turn edits, streaming and tracking | Implemented with deterministic parsing and SSE |
| Voice, Hinglish and suggestions | Browser-dependent speech, limited vocabulary and time-based ranking |
| Group links, weather, persistent cloud storage | Not implemented |

### AI usage log

On 21 December 2026, the entrant supplied the competition brief and authorized Codex to build and publish the application. Codex downloaded the supplied catalogue, designed the architecture, generated the backend, web UI, MCP integration, tests, evaluation harness and documentation, and deployed the service. Codex ran the tests, corrected the bulk-order response after an evaluation failure and checked the public demo and MCP client. The submission summary was drafted with Codex as well. The deployed web planner does not call a hosted language model. This log describes development assistance and does not certify independent authorship or personal code review.

Use Node 24.18+ and npm. No API key or database provisioning is required.

```sh
npm ci --ignore-scripts
npm test
npm run eval
npm start
```

Open http://127.0.0.1:3000 and run `node smoke.mjs` in a second terminal. On Windows use npm.cmd if PowerShell blocks npm.ps1. Local SQLite defaults to twiggy.sqlite. HOST, PORT and DB_PATH override the defaults.

## Test with an MCP client

Create a fresh user. The response is a JSON object with a token. Each token belongs to one user and expires after 24 hours.

```sh
curl -sS https://twiggy-genie-4663.onrender.com/api/eval/token \
  -H 'Content-Type: application/json' \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
```

PowerShell equivalent

```powershell
$base = 'https://twiggy-genie-4663.onrender.com'
$profile = @{diet='veg'; allergens=@('peanut'); city='Bengaluru'; budget=500}
$token = (Invoke-RestMethod "$base/api/eval/token" -Method Post -ContentType 'application/json' -Body ($profile | ConvertTo-Json)).token
```

Select Streamable HTTP in an MCP client, enter the endpoint above and set the header `Authorization: Bearer <token>`. Use a server-side client or the Inspector proxy. Cross-origin browser requests are restricted. Never commit a token. The official SDK client in [smoke.mjs](smoke.mjs) automates discovery, search, a rejected fake confirmation and a successful simulated checkout followed by cancellation.

```sh
node smoke.mjs https://twiggy-genie-4663.onrender.com
```

| Tool | Example input or behavior |
|---|---|
| search_restaurants | `{"query":"dosa","cuisine":"South Indian","veg":true,"max_price":350,"min_rating":4,"max_eta":45}` |
| get_menu | `{"restaurant_id":"R001"}` |
| add_to_cart | `{"dish_id":"D0001","quantity":1}` |
| update_cart | `{"dish_id":"D0001","quantity":0}` removes a line. Use replace_with and positive quantity for swaps. |
| view_cart | `{}` |
| preview_order | `{}` returns the receipt, confirmation_id and expiry in epoch milliseconds. Show the receipt and ask the user. |
| place_order | `{"confirmation_id":"<from preview>"}` only after yes. Above ₹2,000 ask again and include second_confirmation set to true only after another yes. |
| track_order | `{}` for latest or pass order_id |
| cancel_order | `{"order_id":"<from placement>"}` before dispatch |

Supported diets are veg, nonveg, jain and eggetarian. Allergen tags are dairy, egg, gluten, peanut, shellfish, soy and tree_nut. Unknown tags block matches. City names are Bengaluru, Hyderabad, Chennai, Mumbai, Delhi and Pune. Omitting budget defaults to ₹2,000. Search can further restrict min_spice, max_spice, jain and exclude_allergens. All prices are INR. Use max_total on cart changes to impose a tighter spending cap.

The same tools accept JSON POST at /api/tools/{name}. POST /api/signup takes the profile plus email and password. POST /api/login takes email and password. Both return a bearer token. Authenticated routes include GET /api/me, PUT /api/profile, POST /api/logout, POST /api/chat with a text field (NDJSON) and GET /api/events (SSE).

## Reproducible benchmark

Run `npm run eval` for per-intent output. One local Windows run with Node 24.18.0 measured the following.

| Metric | Result |
|---|---:|
| Task success | 36/40 (90%) |
| Detected constraint violations | 0/40 |
| Mean traced tool calls per task | 3.50 |
| Mean chat HTTP time per task | 24.62 ms |
| Model API cost | USD 0 |

[Evaluator](eval.mjs) creates a fresh user for each supplied intent, posts the original text, examines cart and order state, then sends yes for previews and checks the receipt. Timings cover chat turns including confirmation, excluding setup, observation requests and artificial typing delay. Tests run against a local in-memory database. Production network and wake-up times differ. Cost excludes hosting and device resources. The deterministic planner uses no hosted model. Assertions check the supplied constraints, selected dish families, clarification, refusal and confirmation signals. They do not measure unrestricted conversational quality or hidden tests.

**Misses** — 15 and 29 ask for chicken biryani in Delhi and Pune. 20 and 34 ask for dessert in Mumbai and Hyderabad. These cities have no corresponding cuisine in this seed. A clarification or substitute still counts as a miss. Intent 5 counts a budget refusal with a second-confirmation warning and follow-up question. A separate integration test exercises a real ₹2,401 two-yes checkout. Intent 6 has a missing restaurant name. The R007 injection is independently tested.

## Automated regression coverage

On December 21 Codex added a catalogue-driven test generator and corrected an unavailable-cuisine bug where a kitchen name could match an unrelated dish. Run `node coverage.mjs check-all` to exercise all four groups without writing files. The GitHub Actions workflow tests the current seed and saves reusable fixtures for unavailable cuisines, mixed carts, allergen exclusions and confirmation replay respectively on December 22–25, 2026. The generated fixtures join the normal test suite. These commits are authored by the GitHub Actions bot. They are automated outputs, not evidence of daily manual development. The separate cloud task is configured to attempt additional AI-assisted code review and changes.

The scheduled workflow checks the India date and skips existing files. It runs tests, enforces a floor of 36 public successes and zero detected violations, and checks the public MCP endpoint before proposing a change. On December 21 Codex switched the workflow to review-only pull requests and added a manual closed-kitchen test run. On December 22–25 the 10 AM IST run opens a dedicated branch and assigns the PR to the repo owner. A 2 PM IST retry skips existing or closed proposals. The cloud task must open separate PRs for code changes. Neither automation approves or merges. Review the diff and verification link before manually merging. GitHub records the bot as author of generated fixtures.

## Deploy

The public demo runs on one free Render Node instance in Singapore. Use build command `npm ci --ignore-scripts`, start command `npm start`, HOST=0.0.0.0, NODE_VERSION=24.18.0 and health path /health. Allow time for a cold start. The free instance has temporary storage. Restarts and redeploys can reset users, orders and sessions. Get a fresh token after a reset. Use a persistent volume or migrate to managed SQL before handling durable accounts. The public test-token route and simulator are intended for evaluation only.
