# Public demo

A copy of the app with invented data, safe to link from a portfolio. It uses its **own** Supabase
project and its **own** Vercel project, both called `huerta-demo`. It never touches the real shop.
(This is not the local [demo mode](DEMO.md), which runs only on your computer.)

About half an hour. You need your GitHub repository, a free [Supabase](https://supabase.com)
account and a free [Vercel](https://vercel.com) account. You install nothing.

**†** marks a screen label or a result that could not be confirmed in Supabase's, Vercel's or
GitHub's documentation. It may look a little different. If something does not match and you are not
sure, stop and ask.

## Before you start

1. On your repository's GitHub page, with the branch button showing `main`, open
   `supabase/demo/setup.sql`. **You should see** a file. If it is not there, stop: the demo is not
   published yet.

## 1. Create the database

1. In Supabase, choose an organization on the **Free** plan. If yours says Pro or Team, create a new
   organization on the Free plan: a project in a paid one costs money every month.
2. Press **New project**. Name it `huerta-demo`, region **Central EU (Frankfurt)**, and keep the
   database password somewhere private. **You should see** `huerta-demo` at the top of the page.

   You get two free projects. If Supabase asks you to upgrade, stop and ask for help. Never upgrade,
   and never pause or delete the shop's project to make room.
3. Open **Authentication → Sign In / Providers**, turn **off** "Allow new users to sign up" and save†.
4. Open **Realtime → Settings**, turn **off** "Allow public access to channels" and save†.

## 2. Fill the database

Check that the top of the page says `huerta-demo` before **every** step here.

1. Open **SQL Editor**, paste this and press **Run**:

   ```sql
   select count(*) as tables_already_here from pg_tables where schemaname = 'public';
   ```

   **You should see** `0`†. Any other number means this is not a new, empty project: run nothing more.
2. On GitHub, open the folder [`supabase/migrations/`](../supabase/migrations). Take the file with
   the oldest date in its name, press **Copy raw file**† (two overlapping squares), paste it into a
   new, empty query and press **Run**. **You should see** "Success"†.

   Supabase may warn about "destructive operations"†. In the new demo project that is expected:
   confirm it.
3. Do the same with each of the other files there, oldest first. If you see a red **Error**, stop.
4. Copy [`supabase/demo/setup.sql`](../supabase/demo/setup.sql) the same way and paste it into a new
   query. **Do not run it yet.**
5. **In Supabase, never on GitHub**, find the comment that says `EDIT THIS LINE`. In the line just
   below it, change only `NO`, so that it reads:

   ```sql
   select set_config('huerta.demo_confirmation', 'THIS IS THE DEMO PROJECT', true);
   ```

6. Check the project name, make sure no text is highlighted, and press **Run** (confirm the warning†).
   **You should see** "Success"†.

   If it says `DEMO_SETUP_REFUSED`:
   - `edit the line`: the line was not changed, or the wrong one was.
   - `apply the migrations first`: do steps 2 and 3.
   - `this database already has data`: you are in the wrong project. Close it. Never delete or empty
     anything to get past this message.
7. Run this:

   ```sql
   select jobname, schedule, active from cron.job;
   ```

   **You should see** one row: `huerta-public-demo-reset`, `0 2 * * *`, active. This is the nightly
   reset.

   If there is no row, or it says `cron.job` does not exist: open **Integrations → Cron**, enable
   `pg_cron`†, run the line below, then run the check again.

   ```sql
   select cron.schedule('huerta-public-demo-reset', '0 2 * * *', 'select public.public_demo_reset()');
   ```

Run nothing else: not `supabase/seed.sql` and not `supabase/local-stubs.sql`.

## 3. Create the website

1. In Vercel, pick your personal **Hobby** account in the switcher at the top, not a Pro team. Never
   press **Upgrade** or start a trial.
2. Open [vercel.com/new](https://vercel.com/new), choose the same GitHub repository, and name the
   project `huerta-demo`. **Do not press Deploy yet.**
3. In Supabase (`huerta-demo`), press **Connect** and copy the project address. It looks like
   `https://abcdefghij.supabase.co`. Copy nothing after `.co`.
4. In Supabase, open **Settings → API Keys**. You need the **publishable** key (starts
   `sb_publishable_`) and a **secret** key (starts `sb_secret_`).
5. Make two secrets. Open **PowerShell** on your computer and run this line. It copies a new random
   secret without showing it:

   ```powershell
   $b = New-Object byte[] 36; [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($b); [Convert]::ToBase64String($b) | Set-Clipboard
   ```

   Paste it into `AUTH_SECRET` (next step). Run the line **again** for `CRON_SECRET`.
6. In Vercel, under **Environment Variables**, add exactly these six. If it asks for a **Type**,
   choose **Secret** where the last column says yes, otherwise **Config**. Two names say ANON and
   SERVICE_ROLE although the keys are now called publishable and secret: that is expected.

| Name | Value | Secret? |
| --- | --- | --- |
| `PUBLIC_DEMO` | `1` | no |
| `NEXT_PUBLIC_SUPABASE_URL` | the demo project's address | no |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | the **publishable** key | no |
| `SUPABASE_SERVICE_ROLE_KEY` | the **secret** key | **yes** |
| `AUTH_SECRET` | the first random secret | **yes** |
| `CRON_SECRET` | the second random secret | **yes** |

   Paste secrets **only** into Vercel's value boxes: never into GitHub, a chat, an email or a
   screenshot. Never use the real shop's keys or secrets. Add nothing else.
7. Press **Deploy**. **You should see** the build finish successfully.
8. In the project, open **Settings → Domains** and copy the short address that ends `.vercel.app`.
   Use that one in your portfolio: the long ones ask visitors to log in to Vercel.
9. Open the short address in a private window. **You should see** "¿Dónde trabajas hoy?" under a
   thin white strip that starts with "Demo".
10. Press a shop under **Tiendas**. **You should see** the demo PINs: **1234** (manager) and
    **5678** (shop). Enter `5678`.
11. The first visit loads the data. Wait a few seconds and reload. **You should see** products with
    prices and stock†.

## If something is wrong

**Every page shows an error.** In Vercel open the project → **Logs** and look for the message (the
free plan keeps logs for one hour, so reload the site first). Check which project you are in:
`huerta-demo`, or the real shop's.

| The log says | What to do |
| --- | --- |
| `Production environment is not valid`, listing `OWNER_PIN`, `GEMINI_API_KEY` or `TELEGRAM_…` (on `huerta-demo`) | **Do not add them.** `PUBLIC_DEMO` is missing or empty: add it with the value `1`. |
| It names `PUBLIC_DEMO` | In `huerta-demo` set it to exactly `1`. In the real shop delete that variable. |
| `PUBLIC_DEMO=1 is set together with real credentials` | In the real shop: delete `PUBLIC_DEMO` and **keep** the keys. In `huerta-demo`: delete the keys it names. |
| `This database was set up as a public demo` | On `huerta-demo`, `PUBLIC_DEMO` must be `1`. On the real shop, see below. |
| Any other variable name | Correct that variable. |

**The real shop says its database was set up as a demo.** First check its
`NEXT_PUBLIC_SUPABASE_URL`: if it is the demo project's address, put the shop's own address and keys
back. If it really is the shop's database, `setup.sql` was run there by mistake. Stop and ask for
help. Whoever helps removes the mark in that database's SQL Editor and then redeploys the shop:

```sql
select cron.unschedule('huerta-public-demo-reset');
delete from public.public_demo_state where id;
```

**The demo opens with no banner.** Either the database is not marked (do step 2.6, wait a few seconds
and reload), or it holds something the demo did not create and has switched itself off for good.
Run `select public.public_demo_reset();`: if it answers `blocked`, replace the demo project.

**After changing any variable:** check the project is `huerta-demo`, open **Deployments**, press the
**⋯** button on the latest one, then **Redeploy**.

## Using it

- About 140 products sold by weight (some only in season), with invented suppliers, prices and costs.
- Sales in the 3 shops during shop hours (09:00–14:00 and 17:00–20:30 Madrid time), following the
  real holiday calendar: more on Fridays, Saturdays and before fiestas, nothing when the shops are
  closed (the owner screen then says "Cerrado hoy" and shows the last day of trade). Before 09:00,
  "today" is still empty.
- Each open day has something to look at when closing it (*Cierre*): waste, products that ran out, one
  count below zero and a few sales at an old price. The day still adds up to the gram.
- *Compra para mañana* works from that week. The shops open every weekday, and visitors cannot change it.
- *Funciones*: what a visitor switches changes only what they see, in their browser, for a day. Tiendas 1
  and 2 always sell; Tienda 3 starts with its till off (waste and stock only), and a visitor can try it.
- Every night (02:00 UTC) everything goes back to the start, with a week of history.
- Visitors share the data until then: one can see what another did.
- **A free Supabase project pauses after about a week without use.** The site then shows errors. In
  Supabase open the project and press **Resume project**. Open the demo before sending the link.
- Vercel's free plan is for non-commercial use†.

### Reset it now

Open the site once, then run in the **demo** project's SQL Editor:

```sql
select public.public_demo_reset();
```

| Answer | Meaning |
| --- | --- |
| `reset` | Done. |
| `idle` | Nothing to do: nobody has opened the site since the last reset. |
| `blocked` | The database holds something the demo did not create. It will never be wiped, nothing more is invented and the demo PINs stop working. If the name at the top is not your demo project, stop and ask for help. If it is, replace the demo project. |

### Updates and replacing the demo

- An update adds a file to `supabase/migrations/`: run that file in the demo project.
- An update changes `supabase/demo/setup.sql`: replace the demo project.

To replace it: check the name is `huerta-demo`, delete **only** that project (**Settings → General →
Delete project**), redo parts 1 and 2, put the new address and both new keys into the Vercel
`huerta-demo` project, and redeploy.

## What protects the real shop and the demo

- The demo needs **both** `PUBLIC_DEMO=1` in Vercel **and** the mark that only `setup.sql` puts in the
  database. With one of them alone, nothing is invented or wiped. `PUBLIC_DEMO` unset, empty, `0`,
  `false` or `off` means a normal shop.
- `setup.sql` will not run without your edit, or on a database that already has data.
- As soon as the database holds a sale, product, supplier, delivery, waste entry or transfer that the
  demo did not create, the demo switches itself off: nothing is invented or wiped, ever again.
- A shop without `PUBLIC_DEMO=1` refuses to start on a database marked as a demo.
- Visitors cannot get uploads stored, reach Gemini, Telegram or WhatsApp, or type text others read.
  Prices stay between 0,10 and 60 €/kg; a ticket holds at most 15 lines and 40 kg; a shop has at most
  5 transfer requests and the unloading screen about 100 lines waiting; each visitor gets 120 changes
  an hour; wrong PINs only block the person typing them.
