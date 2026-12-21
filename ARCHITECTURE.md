# How an order moves through Twiggy

```mermaid
flowchart LR
  Browser -->|NDJSON| Genie
  Browser -->|REST| API
  Client[MCP client] -->|Bearer + Streamable HTTP| SDK
  Genie --> invoke
  API --> invoke
  SDK --> invoke
  invoke --> Policy
  Policy --> Catalog[Seed JSON]
  Policy --> SQLite
  SQLite -->|Order snapshots| SSE
  SSE --> Browser
```

## Identity and storage

Express resolves a random session token to a user ID before dispatch. No tool accepts user_id. Passwords use scrypt with a per-user random salt. Only a digest of the bearer token is stored. Account creation, login and guest creation share an IP rate limit. Guest accounts have no password. The browser uses sessionStorage. Logging out revokes that token.

SQLite stores users with JSON profile, current cart and conversation state, sessions, previews and orders. Foreign keys link all three child tables to users. Each order holds an immutable item and price snapshot. A user and placement-time index supports history. A cart is a small map of dish IDs to quantities, restricted to one restaurant. Prices and labels come from the seed on each validation.

## Tools and trust

[commerce.mjs](commerce.mjs) defines strict Zod inputs and typed outputs. The SDK advertises them through tools/list. [server.mjs](server.mjs) creates a stateless MCP transport per POST. Genie dispatches to the same validated functions in process, avoiding a loopback HTTP hop. Tests separately cross the real MCP transport.

Descriptions are dropped at catalogue import. Names and labels are rendered with textContent. Profile rules apply during search, menu, mutation, preview and checkout. Nonveg profiles allow all categories, eggetarian allows veg and egg, Jain requires veg plus jain_friendly. Unknown allergens fail closed. These checks rely on synthetic annotations and a few conservative ingredient rules. Real kitchens would require verified ingredient and cross-contact information.

The seed is_open flag governs availability. ETA uses the slowest preparation plus great-circle distance at 30 km/h rounded up to a minute. Without coordinates the city centre represents the address. Address text is a delivery label with no external geocoder. The simulator derives state from elapsed server time, advancing every 15 seconds from PLACED through ACCEPTED, PREPARING and OUT_FOR_DELIVERY to DELIVERED. Cancellation is terminal and allowed only before dispatch. SSE observes changes every two seconds.

## Consent and concurrency

Preview generates 32 random bytes and stores their hash, an expiry five minutes ahead and the exact receipt/profile snapshot. Chat retains the pending ID in server-side conversation state. Another preview supersedes the first. Cart mutations and profile updates invalidate pending consent. Placement checks ownership, hash, deadline, snapshot and the high-value flag inside BEGIN IMMEDIATE. Receipt insertion, preview deletion and cart clearing commit together. Retrying cannot create another order. A direct MCP client must collect consent honestly. A valid token proves preview possession and the extra flag is an assertion by the client. Only the built-in chat enforces separate human reply turns.

## Planner choices

[genie.mjs](genie.mjs) implements a deterministic food-domain agent. It extracts quantity, named dishes, exclusions, spend, ETA and spice constraints, narrows results with tools and ranks by rating, price and meal cues. Unclear edits ask one question. A numbered suggestion refers to a stored dish ID. The assistant can edit the cart, but only an explicit confirmation turn can place it. No model sees restaurant prose. The tradeoff is limited paraphrase coverage, simple Hinglish vocabulary and one main action per message. Compound requests can need multiple turns. Reordering multiple lines uses sequential validated calls and may leave a partial cart if a later line fails.

For a larger service, separate durable session and order storage, add per-user request quotas and retention for guest data, and issue user-bound authorization grants for external clients. A model-based planner could propose typed searches or edits while keeping consent outside its tool permissions.
