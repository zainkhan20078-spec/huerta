# Public demo

A hosted copy of the app with invented data that looks like a busy shop, safe to link from a
portfolio. It is a **separate** Supabase project and a **separate** Vercel project. It never touches
the real shop.

This is not the local [demo mode](DEMO.md) (`DEMO_MODE`), which only runs on your own computer.

## What visitors get

- A yellow banner on every screen saying the data is invented (Spanish and English).
- Fixed demo PINs, written on the PIN screen: **1234** (manager) and **5678** (shop). They are part
  of the code, work only on the demo, and are not secrets.
- Tills with a simulated scale already switched on.
- Sales in the 3 shops **every day**, Sundays and holidays included, during shop hours
  (09:00–14:00 and 17:00–20:30 Madrid time), deliveries when stock runs low, some waste, a delivery
  waiting to be priced and pending transfer requests. Before 09:00, "today" is still empty; the last
  7 days are full.

Every night the data goes back to the start, with a full week of history. Between resets, a visit
fills in the hours that have passed, after the page has loaded (reload to see them).

## How the safety switches work

The demo behaviour needs **both**:

1. the setting `PUBLIC_DEMO=1` on the Vercel project, and
2. a mark inside the database that only [`supabase/demo/setup.sql`](../supabase/demo/setup.sql)
   creates, when someone runs it by hand.

With the setting but no mark, the app behaves like a normal shop: no invented data, no banner, no
PINs on screen.

Because the demo database is emptied every night, there are more locks around that:

- `setup.sql` refuses to run until you edit one line in it, and on a database that already has
  products, suppliers, invoices, sales or stock. It writes no data itself.
- The invented data is loaded by the website, on its first visit, into an empty marked database.
- The nightly reset does nothing unless the website has been visited in demo mode since the last
  reset, and **stops for good** if it finds a single sale that no demo till made.

## Setup

About half an hour. You need the GitHub repository, a free [Supabase](https://supabase.com) account
and a free [Vercel](https://vercel.com) account. You do not need to install anything.

### 1. Create the database

1. Supabase → **New project**. Name it something you cannot confuse with the shop, such as
   `huerta-demo`. Region: **Frankfurt (eu-central-1)**. Keep the database password somewhere safe.
2. Authentication → Sign In / Providers → turn **off** "Allow new users to sign up".
3. Realtime → Settings → turn **off** "Allow public access".

### 2. Prepare it

In the **demo** project (check the name at the top of the page every time), open **SQL Editor**. For
each file below: open it on GitHub, copy the whole file, paste it into a new query, press **Run**
and wait for "Success" before the next one.

1. Every file in [`supabase/migrations/`](../supabase/migrations), in name order (oldest date first).
2. [`supabase/demo/setup.sql`](../supabase/demo/setup.sql). **Before pressing Run**, find the line
   marked `EDIT THIS LINE` and replace `NO` with `THIS IS THE DEMO PROJECT`.
3. Check that the nightly reset is scheduled. Run this; it must return one row,
   `huerta-public-demo-reset`, with `active` true:

   ```sql
   select jobname, schedule, active from cron.job;
   ```

   If it says `cron.job` does not exist, turn on **pg_cron** (Database → Extensions) and run
   `select cron.schedule('huerta-public-demo-reset', '0 2 * * *', 'select public.public_demo_reset()');`

Run nothing else: not `supabase/seed.sql` and not `supabase/local-stubs.sql`. If step 2 says
`DEMO_SETUP_REFUSED`, read the rest of the message: you have not edited the line, or you are in the
wrong project.

### 3. Create the website

1. Vercel → **Add New → Project** → import the same GitHub repository again. Give it a different
   name, such as `huerta-demo`. Framework: Next.js. Its production branch must contain this file.
2. Before deploying, add these **Environment Variables** (Production). The three Supabase values are
   in the **demo** project: Project Settings → API.

| Name | Value | Secret? |
| --- | --- | --- |
| `PUBLIC_DEMO` | `1` | no |
| `NEXT_PUBLIC_SUPABASE_URL` | the demo project's URL | no |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | the demo project's `anon` key | no (the browser sees it) |
| `SUPABASE_SERVICE_ROLE_KEY` | the demo project's `service_role` key | **yes** |
| `AUTH_SECRET` | a new random text of 40+ characters (a password manager can make one) | **yes** |
| `CRON_SECRET` | another new random text of 20+ characters | **yes** |

Never reuse the real shop's secrets or keys. There are no PIN variables: the demo uses its own.

Add nothing else. In particular **no** `GEMINI_API_KEY` and no Telegram or Twilio variable (the demo
refuses to start if it finds one), and no `SUPABASE_JWT_SECRET`: without it the public Realtime
connection stays off and the tills simply refresh every few seconds.

3. **Deploy**. Open the site, pick a till and check that the banner and the PINs are there. The first
   visit loads the data: wait a few seconds and reload.

If there is no banner, the mark is missing (run step 2.2 in the demo project) or `PUBLIC_DEMO` is
not `1` (fix it, then redeploy). Until both are there, logging in says the service is not configured.

The scheduled jobs in `vercel.json` also appear on this project. In the demo they do nothing.

## Resetting the data

It happens by itself every night (02:00 UTC). To do it now, open the site once, then run in the
**demo** project's SQL Editor:

```sql
select public.public_demo_reset();
```

| Answer | Meaning |
| --- | --- |
| `reset` | Done: everything is back, with a full week of history. |
| `idle` | Nothing to do: nobody has opened the site since the last reset. |
| `blocked` | A sale that no demo till made is in the database. It will never be wiped. Check you are in the demo project; if you are, create a new demo project. |

After an update that adds a file to `supabase/migrations/`, run that file too. After an update that
changes `setup.sql`, create a fresh demo project: the file only runs on an empty database.

## Limits

- **Free Supabase projects pause after about a week without activity.** The site then shows errors,
  and the nightly reset does not run. Open the project in Supabase and press **Restore**. Open the
  demo before sending someone the link.
- Free plans also cap the number of projects and the database size.
- Vercel's free plan is for non-commercial use.
- Visitors share one set of data until the night's reset: one can see what another did.

## What visitors cannot do

- Upload anything that is kept: scans and crate photos are not stored, and get a ready-made answer.
- Reach Gemini, Telegram or WhatsApp.
- Type text that others will read: a manual item must be a product that already exists.
- Set a price outside 0,10–60 €/kg, or a cost above the price.
- Sell more than 60 kg in one ticket, date a sale more than 24 hours back, or receive more than
  100 crates or 2.000 kg of one product.
- Have more than 5 transfer requests pending per shop.
- Make more than 120 changes an hour each, or 1500 an hour all together.
- Lock everyone out with wrong PINs: 5 wrong PINs block that visitor's address for 15 minutes only.
