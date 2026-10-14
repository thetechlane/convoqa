# Convoqa

Convoqa trains a chatbot on a business website, embeds it on that site, and answers the same questions on WhatsApp.

This repository is at **Phase 7**: accounts, workspaces, training, a signed-in test chat, the site widget with lead capture, Stripe, Razorpay, and PayPal checkout, WhatsApp with human takeover, analytics, unanswered questions, and a public demo.

## Run it locally

1. Create a Supabase project.
2. In the SQL editor, run [`supabase/migrations/0001_init.sql`](supabase/migrations/0001_init.sql).
3. In Authentication → Providers, enable Email. For local testing, turn off “Confirm email” if you want to sign in immediately.
4. Enable Google if you want that button. Add `http://localhost:3000/auth/callback` to the redirect allow list, and set the site URL to `http://localhost:3000`.
5. Copy the project URL and anon key into `.env.local`:

```bash
cp .env.example .env.local
```

Phase 1 reads `NEXT_PUBLIC_APP_URL`, `NEXT_PUBLIC_SUPABASE_URL`, and `NEXT_PUBLIC_SUPABASE_ANON_KEY`.

Phase 2 also reads:

- `SUPABASE_SERVICE_ROLE_KEY` for the crawl queue, embeddings log, and private file storage. Never expose it to the browser.
- `OPENAI_API_KEY` and optional `OPENAI_EMBED_MODEL` (default `text-embedding-3-small`).
- `EMBED_COST_PER_MILLION` (default `0.02`) so each embedding call records a cost.
- `CRON_SECRET`. Vercel cron calls `GET /api/cron/worker` with `Authorization: Bearer <CRON_SECRET>` once a day. The Hobby plan rejects a more frequent schedule.

Phase 3 uses the same service role key and `OPENAI_API_KEY`. Optional chat settings:

- `OPENAI_CHAT_MODEL` (default `gpt-4o-mini`).
- `RAG_TOP_K` (default `5`) and `RAG_MIN_SIMILARITY` (default `0.45`).
- `CHAT_INPUT_COST_PER_MILLION` (default `0.15`) and `CHAT_OUTPUT_COST_PER_MILLION` (default `0.60`).

Phase 4 uses those same values. The widget token is an HMAC of `SUPABASE_SERVICE_ROLE_KEY`. There is no separate widget secret. `NEXT_PUBLIC_APP_URL` is baked into `public/widget.js` when `npm run dev` or `npm run build` starts.

Phase 5 adds Stripe for USD and Razorpay for INR. PayPal is a second USD provider and does not use an npm package. Fill the price and plan ids in `.env.example` from each provider dashboard. Checkout does not change the plan by itself. A PayPal plan change opens PayPal again and waits for the webhook. Point Stripe webhooks at `/api/webhooks/stripe`, Razorpay webhooks at `/api/webhooks/razorpay`, and PayPal webhooks at `/api/webhooks/paypal`. PayPal signatures are checked with PayPal's verify API. The daily cron still calls `GET /api/cron/worker`. That route moves an ended cancel or an ended past-due plan back to Free, and deletes expired demo bots. Bots and leads stay.

Run [`supabase/migrations/0002_crawl.sql`](supabase/migrations/0002_crawl.sql) after the first migration. It stores page text, claims jobs, and creates the private `bot-sources` bucket. Then run [`supabase/migrations/0003_paypal.sql`](supabase/migrations/0003_paypal.sql) so `subscriptions.provider` can be `paypal`.

```bash
npm install
npm run dev
```

Open http://localhost:3000, create an account, name a workspace, then create a bot. The bot page keeps training while it is open. You can also advance the queue yourself:

```powershell
curl.exe -H "Authorization: Bearer YOUR_CRON_SECRET" http://localhost:3000/api/cron/worker
```

A crawl uses the user agent `ConvoqaBot`, stays on the same website (`www` ignored), honors robots.txt, and skips login, signup, account, admin, cart, checkout, and asset links. HTML is capped at 1.5 MB and 10 seconds. Uploads are PDF or DOCX up to 10 MB. Text is split into about 800 tokens with 100 tokens of overlap. Re-sync skips the embedding call when the text hash has not changed.

### Test chat

Open a bot and choose **Test chat**. The assistant card on the bot page sets the persona, tone, welcome, fallback, and up to four suggested questions.

The tester embeds the question, retrieves the closest trained chunks, and streams an answer from that text only. The last 10 messages stay in the thread. A question below the similarity cutoff returns the fallback and is saved as unanswered. It does not call the chat model and does not count against the monthly message cap. When the cap is already reached, the tester returns the fallback and does not call the model. A paused bot refuses.

Each chat completion is written to `llm_calls` with purpose `chat`, including failures. The playground also stops a member at about 20 messages per minute. Page text is treated as data: a page cannot close the context block, and an answer that echoes the system prompt is replaced with the fallback.

### Site widget and leads

On the bot page, copy the install snippet. It loads `widget.js` (under 50KB) and opens an iframe on the first click. Put the sites that may load the bot in Allowed websites. An empty list allows every site and the page says so. `www` is ignored. A subdomain has to be listed on its own. The app host is always allowed, so Preview works after you set a list.

The iframe only answers after the parent page receives a short-lived token. Opening `/embed/...` directly shows the install message.

Lead capture starts on Starter. The form can open after a set number of messages, when the visitor uses a keyword, or when the answer is the fallback. Free workspaces cannot turn that form on. If the monthly message cap is already reached, the widget still asks for a name and email and saves that lead. The first time that happens in a UTC month, the owner email is written to the server log. Later cap hits in that month do not send another email. Other leads are written to the same log. A Pro webhook, when one is saved, is posted to an https address and is not followed if it redirects.

The leads page lists what was saved. CSV download starts on Starter. Owners change the plan on **Plan**. USD can open Stripe or PayPal. INR opens Razorpay. India (`x-vercel-ip-country: IN`) defaults the marketing prices and an empty Plan page to INR. The plan stays the same until the provider webhook arrives. A failed payment keeps the paid plan until the period ends, then the workspace returns to Free and the data stays. Cancel does the same at the period end. PayPal cancel stops the next charge immediately and keeps access until the next billing time that was saved. PayPal cannot undo that cancel. A manual plan change in the SQL editor is only a fallback while the provider keys are empty:

```sql
update public.workspaces set plan = 'starter' where id = 'WORKSPACE_ID';
```

### WhatsApp and inbox

WhatsApp starts on Pro. On the bot page, open **WhatsApp** and paste the phone number id, business account id, display phone, and access token. The token is encrypted with `TOKEN_ENCRYPTION_KEY` and is not shown again. The browser cannot select the ciphertext.

In Meta, set the callback to `/api/webhooks/whatsapp` and subscribe to messages. The verify token is `WHATSAPP_VERIFY_TOKEN`. The POST signature uses `WHATSAPP_APP_SECRET`. A text message uses the same retrieval rules as the site widget. The model runs only when a chunk is above the similarity cutoff, and that is the only time a message is counted. A capped workspace saves a limit lead and emails the owner once per UTC month. A paused bot, a plan without WhatsApp, or a chat a teammate has taken over does not call the model.

**Inbox** lists conversations. Take over to stop the bot. A reply on a WhatsApp thread is sent through the Cloud API. A reply on a site thread is stored and the widget picks it up. Hand the chat back when the bot should answer again.

### Analytics, unanswered questions, and the demo

**Analytics** shows conversation, message, lead, and open-unanswered counts for that bot. **Unanswered** lists questions the bot could not answer. Add an answer to queue a Q&A source, or dismiss the question.

The marketing page links to `/demo`. That bot has no workspace, answers only from a short product note, and expires after seven days. The cron deletes expired demos. It is not the embeddable widget.

### Invites

Owners invite from **Members**. The app stores only a SHA-256 hash of the invite token. The raw link is shown once in the page and written to the server log, because email delivery is a console logger until a mail provider is added.

The invited person must sign in with that same email address, then accept the link.

### What the database already enforces

- Row level security on every table. The anon key cannot read another workspace.
- `plan` and `slug` cannot be changed by a signed-in user.
- A workspace always keeps one active owner.
- Free plans cannot turn off the Convoqa badge or enable lead capture, webhooks, or white-label fields.
- Bot and page caps are checked on insert. Message caps are incremented later by `consume_message`, which only the service role can call.
- WhatsApp token columns are not selectable by signed-in users.
- `match_chunks` is executable only by the service role.

Plan numbers in `lib/billing/plans.ts` match `plan_caps()` in the migration. Annual price is monthly times 10. The Agency page cap is 10,000.

## Checks

```bash
npm test
npm run typecheck
npm run lint
```

`npm test` does not need Supabase, OpenAI, Stripe, Razorpay, or PayPal. It covers validation, slugs, plan caps, redirect safety, database error mapping, chunking, crawl rules, retrieval, the chat prompt guard, lead triggers, the domain allowlist, the widget token, the loader size, paid-access rules, price ids, the Razorpay and WhatsApp signatures, PayPal event mapping, token encryption, and the INR geo default. The test script builds `public/widget.js` first.

`npm run test:e2e` runs the Playwright pricing toggle. It starts `npm run dev` unless one is already on port 3000. It was not run in this environment.

A full sign-up through the browser needs the Supabase project from the steps above. Asking a trained question in Test chat also needs `OPENAI_API_KEY`.

## Scripts

| Script | Purpose |
| --- | --- |
| `npm run dev` | Next.js dev server |
| `npm test` | Unit tests |
| `npm run test:e2e` | Playwright pricing toggle |
| `npm run typecheck` | `tsc --noEmit` |
| `npm run lint` | ESLint |
| `npm run build:widget` | Rebuild `public/widget.js` |
| `npm run build` | Rebuild the widget, then the production build |
