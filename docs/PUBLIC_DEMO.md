# Public demo

A copy of the app with invented data, safe to link from a portfolio. It needs no database and no
keys, so it cannot reach the real shop. Huerta's own is at <https://huerta-demo.vercel.app>. Setting one up takes
about five minutes.

(The local [demo mode](DEMO.md) is something else: it runs only on your computer.)

## Where to put it

**In a Vercel team of its own, never the one that runs the shop.** On the free plan, all the
projects of a team share one monthly allowance. Anybody can open the demo. If its visitors use the
allowance up, Vercel can pause everything in that team, the shop included, and it does not start
again by itself.

The simplest arrangement is the shop in a paid (Pro) team and the demo in your free personal
(Hobby) one. The shop belongs in a paid team anyway: Vercel's free plan is only for personal or
non-commercial use.

Do not keep them apart by opening a second Vercel account with the same GitHub login. Vercel then
disconnects GitHub from the first account, and the shop stops getting updates.

## Set it up

1. In Vercel, choose your free **Hobby** team at the top. If the shop is in there too, stop and ask
   for help.
2. Open [vercel.com/new](https://vercel.com/new), choose this GitHub repository and name the project
   `huerta-demo`.
3. Under **Environment Variables** add one: name `PUBLIC_DEMO`, value `1`. Add nothing else.
4. Press **Deploy** and wait until it finishes.
5. Open **Settings → Domains** and copy the short address that ends in `.vercel.app`. Use that one
   in your portfolio: the long ones ask visitors to log in to Vercel. Shared in a chat or on LinkedIn,
   it shows a picture of three crates and says what it is in English and Spanish.
6. Open it in a private window. **You should see** a white strip that starts with "Demo", and three
   shops with pictures. Press **Tienda 1**, then **Entrar con el PIN 5678**. **You should see**
   products with prices. The manager's screens open with `1234`.

## If something is wrong

| What you see | What to do |
| --- | --- |
| The build stops: `PUBLIC_DEMO=1 is set in a project that also has …` | Check which project you are in. **The shop's:** delete `PUBLIC_DEMO` and keep all the rest. Nothing was published and the shop keeps working. **`huerta-demo`:** delete the variables it names. |
| The build stops: `PUBLIC_DEMO has a value that is neither yes nor no` | In `huerta-demo`, set it to `1`. In the shop's project, delete it. |
| The **shop's** build stops: `… has a PIN that the public demo's guide prints` | The shop uses `1234` or `5678`, which anybody can read on this page. Choose another PIN there, deploy again and tell the staff. Until then the shop goes on as it was. |
| Vercel does not accept the repository | The free plan takes a private repository from your own GitHub account, not from a GitHub organization. Ask for help. |
| The build works, but every page shows an error | `PUBLIC_DEMO` is missing in `huerta-demo`: add it with the value `1`. |
| `DEPLOYMENT_PAUSED` | The free allowance of the month is used up. The shop is not affected. [What Vercel says about it](https://vercel.com/docs/errors/deployment_paused). |
| "La demo está muy ocupada", again and again | Many people at once, or somebody is attacking it: see [below](#what-a-stranger-can-still-do). |

You change variables in the project under **Environment Variables**. A change counts only after a new
deployment: open **Deployments**, press **⋯** on the latest one and choose **Redeploy**.

## What visitors see

- **Their own copy of the three shops.** They can sell, note waste, move stock, publish prices, close
  the day and switch functions on and off. Nobody else sees it.
- **Their changes stay in their own browser** for 12 hours, until they press **Empezar de nuevo**
  at the foot of the first screen, or until you publish a new version. About 50 sales or 15 scanned
  invoices fit. After that the oldest sales and waste entries are forgotten first. When none are
  left, the app asks them to start again.
- **Two tills and one scale shop.** Tienda 1 and 2 sell on their tablets; Tienda 3 sells on its own scale,
  so it has a total a day and no tickets, and its tablet opens on "Cerrar tienda". Behind it stand finished
  evenings: totals, waste, the drawers since the first of last month, one night without a total (always the
  last opening day at least four days back that is not a Thursday, so that one day moves) and two uncounted days a month in
  Tienda 2. On Wednesdays one drawer was short at first and then fitted, which **Cierre** says under **Por revisar**. An evening of the demo's own is written at 06:00 of the next morning.
- **Counts, new prices and an order.** Tienda 3 counted its six best sellers each evening of the last ten
  days of trade, so **Compra** works out its use of them. One evening in five days somebody in Tienda 2 counted
  "nada" of Tomate Daniela with some 40 kg on record, which **Compra** says cannot be right. Tienda 3 finds five
  prices to key into its scales, four of fruit and vegetables and the cola, and the next order has a budget.
- **Packaged goods.** Eight invented ones, sold by the unit, one with an offer. Every week each shop gets its cases
  and sells as many, so that Tienda 1 is always at or under its minimum of beans, which **Compra** asks for. On
  Thursdays the lines of Tienda 3's scale are typed in too, one of them at the price of before.
  A manager can switch a till off. From then on no invented customers buy there,
  only for that visitor.
- **If they change something in two tabs at the same instant,** one of the two changes can be lost.
  Both tabs then show the same.
- **Trade that is always up to date:** about 120 products in season, in shop hours, busier on Fridays
  and Saturdays and before a fiesta, and nothing on the real holidays of Zaragoza. Before 09:00
  "today" is still empty. The ten days of trade before are there too, and a day that is over does not change.
- **An invented answer for any photo they scan.** No photo is kept, and nothing is sent to anybody.
- **A short wait** if they are the first after a quiet while: a second or a few. It is longer once the
  days the last publication made ready have run out ([below](#looking-after-it)).

## What a stranger can still do

The demo has no way to the shop, and no visitor can see or change what another one does. In December
2026 somebody attacked it on purpose to check this; what they broke is repaired. What remains:

- **Slow it down.** Visitors take turns by internet address. While somebody sends hundreds of requests
  at once, the others wait some seconds for each screen. Whoever shares that address, such as the same
  office or Wi-Fi, waits longest or reads "La demo está muy ocupada". Somebody with hundreds of
  addresses can shut out everybody. It recovers by itself soon after the flood stops.
- **Use up the free allowance of the month,** if they keep that up for some hours. The demo then
  shows `DEPLOYMENT_PAUSED`.

If it happens, open the project in Vercel, then **Firewall**, **⋯** at the top right, **Enable Attack
Mode**, and choose 24 hours. It is free. Visitors then pass a short check before the demo opens.
([What Vercel says about it](https://vercel.com/docs/vercel-firewall/attack-mode).)

**Do not put another service such as Cloudflare in front of the demo.** All visitors would then seem to
come from the same few addresses, and one of them could hold up all the rest.

## Looking after it

There is nothing to reset and nothing that runs at night. Each time you publish the app, the demo is
renewed too.

**Each publication makes the next 35 trading days ready, some six weeks**, so that the first visitor
hardly waits. After the last of them the demo goes on working, but that first visit takes some seconds
longer. To renew them, open **Deployments** in the demo's project, press **⋯** on the latest one and
choose **Redeploy**: before you send the link to somebody, for instance.

**Once a year, in autumn, the holiday calendar needs the next year's dates**, for the shop and the
demo alike ([DATABASE.md](DATABASE.md), "Holiday calendar"). It now ends on **31 December 2027**.
Without new dates the demo goes on working, but it trades on holidays. **Put a reminder for October
2027 in your own calendar.** From then on the real shop also says so at the top of **Compra**, until
the dates of 2028 are in.

For developers: [ARCHITECTURE.md §10](../ARCHITECTURE.md#10-the-public-demo).
