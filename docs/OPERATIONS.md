# Operations runbook

How to watch the running system and what to do when something goes wrong. Setting it up is
[DEPLOYMENT.md](DEPLOYMENT.md); the bot and crons are [AUTOMATION.md](AUTOMATION.md).

## 1. Health check

`GET https://<domain>/api/health` (public, never cached):

| Answer | Meaning |
| --- | --- |
| `200 {"status":"ok","db":"up","commit":"<sha>"}` | The app runs and the database answered within 2 s. `commit` is the deployed git commit. |
| `503 {"status":"degraded","db":"down",…}` | The database did not answer. The tills keep selling offline (§3). Check the Supabase dashboard and status page. |
| `503 {"error":{"code":"NOT_CONFIGURED",…}}` | Supabase variables are missing. Fix them in Vercel and redeploy. |
| `500` on every route | The server did not start: see the logs for `Production environment is not valid:` (§2). |

Point an uptime monitor (any HTTP checker) at it every 5 minutes, at least during opening hours,
and have it alert the owner's phone. Run it by hand after every deploy.

## 2. Logs

Vercel → Project → Logs. The server writes one JSON line per event:

```json
{"level":"error","event":"route.failed","route":"pos/sales","request_id":"fra1::…","status":503,"code":"DB_UNAVAILABLE","err":{"name":"DbError","message":"…","code":"57014"}}
```

- `level`: `error` needs a person, `warn` was degraded but answered, `info` is normal. Alert on
  `level:error` (Vercel log alerts or a log drain).
- Useful events: `route.failed` (an API call failed unexpectedly), `action.failed` (an owner screen
  action), `request.unhandled` (a page failed; `digest` is the **"Ref."** the error screen shows the
  user, so search for it), `health.db_down`, `proxy.failed`, `cron.sent`, `cron.finish_failed`,
  `webhooks.bot.*`.
- `request_id` is Vercel's request id: it links the line to the request in Vercel's request log.
- PINs, secrets, tokens and cookies are never logged.
- Vercel keeps runtime logs only for a short time (hours to days, by plan). Add a log drain if you
  need history.
- Cron history is in the database: `select * from cron_runs order by run_date desc limit 20;`.

## 3. The till during an outage

The status at the right of every till's second row (phones hide it while all is well, and show the
others as an icon with the number of sales):

| Status | What it means | What staff do |
| --- | --- | --- |
| En línea y al día | Every sale reached the server. | Nothing. |
| Enviando ventas | Sales are being sent. | Nothing. |
| Sin conexión: n ventas por enviar | No connection; n sales are stored on this tablet and are sent by themselves when the connection returns. | **Keep selling.** Reloading is not needed; after a restart the till opens again from its copy (below). |
| Sin conexión, nada pendiente | No connection, nothing waiting. | Keep selling. |
| n ventas sin enviar: revisar (red key) | The server refused n sales. | Tap it: each sale shows the reason, with **Reintentar** and **Descartar**. Tell the owner. |
| Sesión caducada (red key) | The PIN session ended. | Tap it and enter the PIN; waiting sales are kept and sent after. |

- **After a reload or a restart without a network** ("Abrir sin red", `src/lib/offline-pages/`): the
  till, and "Compra" on the owner's phone, open from the copy that device made when it last had a
  network, and say so: "Sin red. Datos de ayer a las 21:40.", at the till with the whole date and
  with what the tablet takes for today. Prices of another day are asked about first. A till's copy
  opens for 72 hours, the owner's list for 24; what was drawn for the owner on a shop's tablet, his
  tills too, no longer than his session. Then, or with the tablet's clock set before the copy was
  made, a page says why it does not open, with the tablet's own date and time. A shop's copy is refused then, not
  deleted: if the clock was wrong, put it right and the till opens again. If the clock was
  already wrong when the copy was made, the tablet may not be able to tell whether it has been put right since: then the
  page asks, "¿Qué hora es?". A browser that has never opened the till, or has no service workers, still needs the network. While the server answers but its database does not, **do
  not reload**: the copy is only for "no network", and the till that comes has no products until the
  database is back. What a tablet noted after the copy was made is kept beside it and shown.
  "Salir", a new PIN and "Empezar de nuevo" delete the copies; so does a sale that finds no room on
  a full tablet.
- **If "Abrir sin red" itself is at fault**: switch it off in "Funciones". Every device deletes its copies and its
  worker at its next load with a network, whatever its pages do, because the browser asks for `/sw.js` by itself. If
  "Funciones" cannot be reached, deploy with `WORKER_ALLOWED = false` (`src/lib/offline-pages/worker.ts`). **Never go
  back to a release from before "Abrir sin red".** That release cannot add to a copy what is noted on it: a tablet that
  has not loaded a page since would open the old copy when its network goes, for up to 72 hours, and a payment noted
  meanwhile would not be listed and could be noted twice. If it has happened all the same: load any page once, online, on
  every tablet. The worker sees that the release knows no copies, and deletes them and itself.
- **Before going back to release 5** (the release before "Guardando la venta"), get every tablet online with nothing
  waiting, then reload it. If an entry waits as "de otra versión", do not note it again: it arrives once when this version
  returns. Release 5 does not list such a payment, so it could be noted twice, and a till still open on this version can
  leave out `sent_at`, which release 5 refuses. Going back past release 5 stays forbidden, as above.
- **"Guardando la venta en esta tablet" stays for more than about a minute:** the tablet's storage does not answer. Reload
  the page, look in "Cierre" or in the tickets whether that sale is there, and only then charge it again. There is no time
  limit on purpose.
- **After an update, reload each tablet once**, online and with nothing waiting to be sent: until then it sells as before and
  does not show what the update brought (packaged goods, for one).
- **Sales older than 30 days are refused** (`SALE_TOO_OLD`): a tablet that stays offline for a
  month must reconnect before then. Refused sales stay in the "Ventas sin enviar" list on that
  tablet until someone retries or discards them.
- On the "Otras tiendas" tab, **En directo** means live updates; **Se actualiza cada pocos segundos**
  means the till asks again every few seconds instead (no `SUPABASE_JWT_SECRET`, or the live
  connection dropped).
- If Vercel or Supabase is down, the owner screens show an error with a "Ref." (§2) and the tills
  queue sales as above.

## 4. Lost or stolen tablet, leaked PIN

A till's session is a signed cookie valid for 30 days. There is no list of sessions to revoke: the
way to end them is to change the signing secret.

1. In Vercel, change `STAFF_PIN` (and `OWNER_PIN` if it may be known) and set a new `AUTH_SECRET`
   (`openssl rand -base64 48`).
2. Redeploy. Every device, including the owner's, is signed out.
3. On each remaining tablet, enter the new PIN. Sales queued on a tablet are sent once it is signed
   in again.

## 5. Rotating secrets

Change the value in Vercel (Production), then redeploy. What else each one needs:

| Secret | Also do |
| --- | --- |
| `AUTH_SECRET` | Nothing; every device signs in again (§4), and each tablet gets a new name: the drawer asks once whether "the other tablet" was used. Answer no. |
| `OWNER_PIN`, `STAFF_PIN` | Tell the staff. Existing sessions stay until `AUTH_SECRET` changes. |
| `CRON_SECRET` | Nothing (Vercel sends the new one). |
| `INTERNAL_API_SECRET` | Update the n8n credential. |
| `TELEGRAM_WEBHOOK_SECRET` | Run `setWebhook` again with the new `secret_token` ([DEPLOYMENT.md step 13](DEPLOYMENT.md#4-wire-up-and-verify)); until then every button tap is refused. |
| `TELEGRAM_BOT_TOKEN` | Revoke the old token in @BotFather, then `setWebhook` again. |
| `TWILIO_AUTH_TOKEN` | Promote the secondary token in the Twilio console. |
| `SUPABASE_SERVICE_ROLE_KEY`, anon key, JWT secret | Roll them in Supabase first; the old ones stop working at once. |
| `GEMINI_API_KEY` | Delete the old key in Google AI Studio. |

## 6. Yearly and occasional tasks

- **Holiday calendar, every year before December.** The buying advice needs next year's closures
  and fiestas. Add a new migration with next year's rows, as described in
  [DATABASE.md §6](DATABASE.md#6-applying), push it, and check
  `/api/cron/morning-forecast?dry_run=1&date=<a fiesta date next year>`. The calendar now ends on
  31 December 2027. From three months before, the owner reads it in **Compra**, `npm run check` ends
  with a warning (it never fails for this, so an urgent fix can go out), and every Monday the job
  **Holiday calendar** on GitHub fails and says what to add. In a public repository GitHub stops
  that job after 60 days without activity: do not rely on it alone. The public demo follows the same one, from its next deployment on.
- **New domain.** Update `PUBLIC_BASE_URL` (WhatsApp), redeploy, then register the Telegram webhook
  again with the new URL (DEPLOYMENT.md step 13) or change the Twilio inbound URL.
- **A database restored somewhere else** may come without its setting `jit = off` (a dump of one database leaves it out). Ask
  `show jit`; if it is on, run `alter database postgres set jit = off` once.
- **Backups.** Weekly off-site dump and the quarterly restore drill:
  [DEPLOYMENT.md, Backups and retention](DEPLOYMENT.md#backups-and-retention).

## 7. Content-Security-Policy

Every response carries a `Content-Security-Policy-Report-Only` header (`next.config.ts`): the
browser reports anything the app loads from outside this origin and the Supabase project, but blocks
nothing. To move to enforcement:

1. On a laptop, open the production site with the browser's developer tools (Console) and go through
   a sale, the stock tab, a transfer, an invoice scan and a publish. Look for messages that contain
   "Content Security Policy". The e2e suite runs under the same header and fails any test whose pages
   log such a message (`e2e/support/fixtures.ts`).
2. If there are none, in `next.config.ts` rename the header to `Content-Security-Policy` and add
   `frame-ancestors 'none'` to the policy (browsers ignore it in report-only mode).
3. Deploy and repeat step 1 on a till.

## 8. Incident checklist

1. **Who is affected?** One till or all? Open `/api/health` (§1).
2. **Database down** (`db: down`): check Supabase (paused, over quota, incident). Tell the shops to
   keep selling and not to reload (§3).
3. **Server not starting** after a deploy: the logs say which variable is wrong (§2). Fix it and
   redeploy, or promote the previous deployment ([DEPLOYMENT.md, Rollback](DEPLOYMENT.md#rollback)).
4. **A bad release**: promote the previous deployment, then fix forward.
5. **No 21:30 report or 04:30 advice**: check `cron_runs` (§2) and Vercel → Cron Jobs. Re-send with
   `?force=1` ([AUTOMATION.md §4](AUTOMATION.md#4-vercel-cron)).
6. **A user reports an error**: ask for the "Ref." on the screen and search the logs for it.
7. **Afterwards**: write down when it started and ended, what the tills showed, the Ref./request ids
   and what fixed it.
