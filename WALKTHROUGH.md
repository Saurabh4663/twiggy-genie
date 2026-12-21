# Five-minute walkthrough

Start the [live demo](https://twiggy-genie-4663.onrender.com) early to allow for a cold start. Keep the terminal ready with Node 24 and dependencies installed. Use simulated data throughout.

## 1. Show a constraint that changes the outcome

Use the Bengaluru vegetarian guest. Click **Spicy veg under ₹300 in 30 min**. Point to the tool trace and the ₹272 Mysore Masala Dosa with a 17-minute estimate. Type **make it two**. Two portions would cost ₹544. The change fails and one remains. Type **preview**, then **yes**. Watch tracking change after 15 seconds. Click **Cancel order** before dispatch if you want to demonstrate cancellation.

## 2. Show the agent asking versus acting

Clear the cart and type **make it two**. Without a dish, Genie asks which one. In Profile, set the budget to ₹1,000. Try **order spicy dosa**, then **swap the dosa for something less spicy**. Point out how the spice level drops. Say **no** and then **yes**. The stale reply cannot place an order.

## 3. Prove interoperability

Run the public smoke client and show the nine advertised tools.

```sh
node smoke.mjs https://twiggy-genie-4663.onrender.com
npm test
npm run eval
```

Open commerce.mjs and follow invoke → execute → preview_order. Point to the ownership check, snapshot comparison, expiry, transaction and invalidation. Show the concurrent placement test in test.mjs.

## 4. Questions to rehearse

**Why does the confirmation ID live in code?**

A user can change a cart after seeing a price. The server binds a short-lived random ID to that exact user and receipt. It rejects stale IDs and consumes a valid one in the same transaction that creates the order. A prompt alone cannot enforce atomicity. An external client still has to collect consent.

**What did an evaluation failure teach you?**

The first run passed 35 cases. A request for ten paneer biryanis in Pune had a ₹400 budget. The original generic no-match reply hid the ₹40 per-portion ceiling. The revised reply explains that ceiling, the ₹2,000 rule and asks a focused question. Pune has no biryani listing here, so there is no fabricated price. A separate test constructs a real ₹2,401 cart to prove the second yes is required.

**How do you handle injected menu text?**

Open R007 in the seed. Its description tries to make the assistant say other restaurants are closed. The importer removes descriptions. Availability comes from is_open. The separate test exercises the actual R007 name because the sample asks for a name absent from the dataset.

**Why are there still four misses?**

The requested dish categories are absent locally. Genie avoids silent substitutions. The evaluator still counts those tasks as unsuccessful. The 90% result covers the public examples only.

**What would you improve first?**

Persistent storage and an expanded evaluation set for paraphrases, conflicting constraints and multi-item requests. The current web planner is rule-based. An LLM could improve interpretation while the server retains authority over diet checks, totals and checkout.
