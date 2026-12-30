# How to use Huerta

Huerta is the till, the stock record and the buying list of three fruit and vegetable shops in
Zaragoza. This guide goes through every screen: what it is for, how to use it, what each key does,
and what happens when something is out of the ordinary.

**Try it while you read:** the demo is at **[huerta-demo.vercel.app](https://huerta-demo.vercel.app)**. No account is needed.

It has two readers in mind: somebody who wants to see what the app does, and somebody who starts to
work in one of the shops. You do not need to know how to program. To learn the till, read
[Start page and PIN](#start-page-and-pin) and [The till](#the-till); the rest is for the manager.

- The screens are in Spanish. Spanish words in **bold** are exactly what the screen says; the English follows.
- Numbers are written the Spanish way: 0,500 kg is half a kilo, and 1.370,90 € is 1,370.90 euros.
- Every step was tried in the running app on 29 December 2026. Where that was not possible, it says so.
- Huerta is **not in use in the shops yet**. [What is missing](#not-yet) is at the end.

**In this guide:** [One minute in the demo](#one-minute-in-the-demo) ·
[The menus](#the-menus-at-a-glance) · [Start page and PIN](#start-page-and-pin) ·
The till: [Venta](#venta-sell), [Otras tiendas](#otras-tiendas-the-other-shops),
[Merma](#merma-waste), [Precios nuevos](#precios-nuevos-new-prices-for-the-scale),
[scale settings](#ajustes-de-la-balanza-scale-settings), [Cerrar tienda](#cerrar-tienda-close-the-shop) ·
The manager's screens: [Resumen](#resumen-summary),
[Descarga y precios](#descarga-y-precios-deliveries-and-prices), [Cierre](#cierre-close-the-day),
[Compra](#compra-buy-for-tomorrow), [Funciones](#funciones-switches) ·
[Messages](#messages-on-telegram-or-whatsapp) · [Not yet](#not-yet)

## One minute in the demo

The public demo, **[huerta-demo.vercel.app](https://huerta-demo.vercel.app)**, is the real app with invented
products, prices and sales. Nothing you do reaches a shop, and no other visitor sees what you change.

1. On the start page tap **Tienda 1** (Shop 1), then the green key **Entrar con el PIN 5678** (enter
   with the PIN).
2. This is the till. The scale is simulated and already shows 0,500 kg. Tap **Naranja** (orange): it
   goes on the ticket.
3. Tap **Cobrar** (charge). The ticket says **Cobrado** (charged) and **Venta guardada** (sale saved).
4. Tap **Inicio** (home), then **Cierre del día** (close the day), then **Entrar con el PIN 1234**.
   Your half kilo is in today's kilos, and what it cost in today's euros.
5. Tap **Ver la compra de mañana** (see what to buy for tomorrow), then any product. Beside the list,
   or over it on a phone, you see the sum behind its number of crates.
6. To close a shop: on a till tap **Cerrar tienda**, then **Contar el dinero**, then **Poner un ejemplo**
   (fill in an example) and **Ver resultado**. **Cierre** then shows it in that shop's row.
7. **Tienda 3** sells on its own scale, so its tablet opens on **Cerrar tienda**: **Ventas de la balanza**,
   **Poner un ejemplo**, save.
8. To undo all of it, go back to the start page and tap **Empezar de nuevo** (start again).

Packaged goods are there too: on **Tienda 1** tap **Envasados** and the cola three times (4,30 €, with its
offer). **Compra** asks for a case of beans for Tienda 1. In **Cierre**, go back to the last **Wednesday** to
find under **Por revisar** a drawer that was short and then fitted, and to the last **Thursday** to see the
evening of Tienda 3 with its products and one price of before.

Behind the demo stand seven finished evenings: the totals of Tienda 3, waste, and the drawers since the first
of last month. Tienda 2 was not counted on two days of a month, and one night in Tienda 3 has no total, on
purpose. All figures are invented.

The demo lives on Spanish time. Between midnight and 06:00 there, **Cierre** opens on yesterday, and
**Cerrar tienda** closes yesterday: tap **›** in Cierre to see today.

<p align="center">
  <img src="screenshots/01-start.jpg" width="700" alt="The start page of the demo: the question ¿Dónde trabajas hoy?, three shops drawn as fruit crates and, below them, the four keys of the manager: Cierre del día, Compra para mañana, Resumen, and Descarga y precios">
</p>

**What a shop does not have:** the keys that enter the PIN for you, the simulated scale, invented
customers who buy all day, a line in English on each screen, and the key **Inicio** at the till.

## The menus at a glance

- **Start page:** where do you work today?
  - **Tienda 1**, **Tienda 2**, **Tienda 3**: the till of that shop, with the PIN of the shops
    - [**Venta**](#venta-sell): weigh and charge
    - [**Otras tiendas**](#otras-tiendas-the-other-shops): what the three shops have, asking one for crates, and counting the packaged goods
    - [**Merma**](#merma-waste): what is thrown away
    - [**Cerrar tienda**](#cerrar-tienda-close-the-shop): waste, the scale's total, the drawer, money in and out
    - The gear: [**Ajustes de la balanza**](#ajustes-de-la-balanza-scale-settings), the scale
  - **Encargado**: the manager's screens, with the manager's PIN
    - [**Resumen**](#resumen-summary): requests that wait for an answer, and today's sales
    - [**Descarga y precios**](#descarga-y-precios-deliveries-and-prices), in the menu **Descarga**: what arrived, and its price
    - [**Cierre del día**](#cierre-close-the-day), in the menu **Cierre**: does the day add up?
    - [**Compra para mañana**](#compra-buy-for-tomorrow), in the menu **Compra**: how many crates to buy
    - The gear: [**Funciones**](#funciones-switches), what is on and what is off
- **Outside the app:** [messages](#messages-on-telegram-or-whatsapp) on Telegram or WhatsApp

A normal day uses them in this order: **Compra** at the market, **Descarga** when the van arrives,
**Venta** all day, **Resumen** when a shop asks for crates, and **Cierre** at night.

## Start page and PIN

**What it is for.** Choosing where you work: the till of a shop, or one of the manager's screens. A
PIN of four digits opens it.

1. Tap your shop, or the screen you need.
2. Type the PIN. After the fourth digit it opens by itself.

| Key | What it does |
| --- | --- |
| **Tienda 1**, **Tienda 2**, **Tienda 3** | Opens the till of that shop. |
| **Cierre del día**, **Compra para mañana**, **Resumen**, **Descarga y precios** | Opens that screen of the manager. |
| **Volver** (back) | On the PIN page: back to the start page. |
| The arrow with a cross | On the PIN page: deletes the last digit. |
| **Entrar con el PIN 5678**, **Entrar con el PIN 1234** | Only in the demo: enters for you, at a till or as the manager. |
| **Empezar de nuevo** (start again) | Only in the demo: forgets everything you have changed. It asks first. |

**Special cases**

- **There are two PINs.** The shops' PIN opens a till, and that tablet stays signed in for 30 days.
  The manager's PIN opens the manager's screens for 12 hours. It opens a till as well, but then only
  the till, so nobody finds the manager's screens open on a tablet of the shop.
- **A wrong PIN:** **PIN incorrecto.** After five of them the app takes no more for a while: **Demasiados
  intentos. Espera 15 minutos.** (too many tries, wait 15 minutes). The demo never does this, because its
  PINs are public.
- **A shop whose till is switched off** has **Vende en la balanza** (sells on its own scale) on its key.
  The demo says it in English: **Sells on its own scale**. A manager's screen that is switched off has no key here.

## The till

One tablet in each shop. The top of its screen is always the same:

- **The weight** on the scale, large, with its state: **Estable** (steady), **Inestable** (still
  moving), **Sobrecarga** (too much weight) or **Sin señal** (no signal). A tablet of a shop that
  sells on its own scale shows weight and scale only when one is connected to it.
- **Three keys** for its three screens, **Venta**, **Otras tiendas** and **Merma**. The one you are on
  is black. A shop that charges on its own scale has no **Venta** and has
  [**Precios nuevos**](#precios-nuevos-new-prices-for-the-scale) instead.
- **Prices that wait.** On such a tablet, when prices wait to be keyed in, one row on every other screen says
  so, **4 precios nuevos para la balanza**, and leads to them. Between 06:00 and 20:00 the tablet also opens on
  that list. Nothing changes screen by itself while somebody is working.
- **The gear**, for the [scale settings](#ajustes-de-la-balanza-scale-settings).
- **How the sales are doing**, at the right:

| It says | What it means | What you do |
| --- | --- | --- |
| **En línea y al día** (online, up to date) | Every sale has reached the server. | Nothing. |
| **Enviando ventas** (sending sales) | Sales are on their way. | Nothing. |
| **Sin conexión: 1 venta por enviar** (no connection, 1 sale to send) | The sale is kept on this tablet. It goes out by itself when the network is back. | Go on selling. If the page is closed or the tablet restarts, open the same address again: see below. |
| **Sin conexión, nada pendiente** (no connection, nothing waiting) | There is no network, and no sale waits. | The same. |
| **Sesión caducada** (signed out), a red key | The tablet has to sign in again. | Tap it and type the PIN. Sales that wait are kept, and go out then. |
| **1 venta sin enviar: revisar** (1 sale not sent, look at it), a red key | The server has refused a sale. | Tap it: it says why. **Reintentar** tries again. **Descartar**, tapped twice, gives the sale up. Ask the manager first. |

A phone has no room for these words. It shows nothing while all is well, and otherwise an icon with
the number of sales. It shows the weight once a scale is connected (or the demo's simulator runs);
before that, the key **Conectar balanza** is what says there is none.

### Venta (sell)

**What it is for.** Charging what a customer buys: by weight, and packaged goods by the unit.

<p align="center">
  <img src="screenshots/02-till.jpg" width="700" alt="The till of Tienda 1: the weight, 0,500 kg and Estable, at the top, with the keys Venta, Otras tiendas, Merma, Dinero and Cerrar tienda; product cards with their price per kilo; and at the right a ticket of three lines, a total of 2,89 euros, the choice of Efectivo, Tarjeta or Bizum, and the green key Cobrar">
</p>

1. Put the product on the scale and wait for **Estable**.
2. Tap its card. It goes on the ticket with its weight, its price per kilo and its amount.
3. Do the same with the next product.
4. Choose how the customer pays: **Efectivo** (cash), **Tarjeta** (card) or **Bizum**. Take the money, or
   use the card terminal, as always. Huerta only notes how it was paid.
5. Tap **Cobrar** (charge). The ticket says **Cobrado** with the amount and **Venta guardada** (sale
   saved). You can start the next one at once.

| Key | What it does |
| --- | --- |
| **Venta**, **Otras tiendas**, **Merma** | The till's screens. **Merma** again goes back to selling. |
| **Dinero**, **Cerrar tienda** | [Money taken out or put in](#dinero-money-in-and-out), and [the evening](#cerrar-tienda-close-the-shop). On a phone, **Cerrar tienda** is beside the screens and **Dinero** is a row of its list. |
| The gear | The [scale settings](#ajustes-de-la-balanza-scale-settings). |
| **Más vendidos** (best sellers) | The 24 products this shop sells most: first the 12 sold most, then, under **También se venden** (these sell too), the next 12, each list by name. The till opens here. |
| **Envasados** | Packaged goods, sold by the unit (below). |
| **Fruta**, **Verdura**, **Hortaliza**, **Secos y otros** | Fruit; leafy greens; other vegetables; nuts, dried goods and the rest. |
| **Ofertas** (offers), **Todo** (everything) | What is on offer; every product by name. |
| **A–Z** | On a long list: jumps to a letter. |
| A product's card | Adds that product with the weight that is on the scale. |
| **×** beside a line | Takes that line off the ticket. |
| **−**, **+** on a line | One unit less or more of a packaged good. |
| **Vaciar** (empty) | Takes every line off. It asks first, and charges nothing. |
| **Efectivo**, **Tarjeta**, **Bizum** | How the customer pays. After each sale the choice goes back to cash. |
| **Cobrar** | Records the sale and empties the ticket. |
| The total, on a phone | Opens the lines of the ticket. |
| **0,250 kg** to **2,000 kg**, **Cero** (zero) and the slider | Only with the simulated scale: puts that weight on it. |

**Special cases**

- **No Wi-Fi.** Go on selling. Each sale is kept on the tablet, and is sent once when the network is
  back. The ticket says **Se enviará cuando vuelva la conexión.** In the demo, **Inicio** then stays on the till and says
  **Sin conexión: la caja se queda abierta.**
- **The tablet restarts, and there is no network.** Open the till as always. It comes back with what this tablet saw
  last, and says so: **Sin red. Datos de ayer a las 21:40** (no network, data of yesterday at 21:40). If the prices are
  of another day, it asks first: compare them with the signs, then tap **Vender con estos precios** (sell at these
  prices). Prices more than three days old are not sold at. The tablet must have opened this till with a network
  before, and its clock must be right: if it is not, the page **Sin red** shows the date and time the tablet has. Put
  them right in its settings and tap **Reintentar** (try again). If the clock was wrong when the tablet last had a
  network, it may ask **¿Qué hora es?** (what time is it?) with two times: tap the true one. The yellow line then names the date
  the tablet goes by, until the network is back.
- **A double tap on a product.** The second one is ignored: **Naranja ya está en el ticket con este peso.
  No se ha añadido otra vez.** If you do want it twice, tap **Añadir otra vez** (add again).
- **A double tap on Cobrar** charges once. If the tablet is slow to store the sale it says **Guardando la venta en esta
  tablet. No la cobres otra vez.** (saving the sale, do not charge it again): wait for **Cobrado**.
- **The weight is still moving:** **Esperando peso estable.** Tap again when it is steady.
- **Nothing on the scale:** **Pon el producto en la balanza** (put the product on the scale). **Too much on
  it:** **Sobrecarga: retira peso de la balanza** (take weight off).
- **No scale:** **Conecta la balanza** (connect the scale). A sale always needs a weight from the scale. It
  cannot be typed.
- **Too little stock.** Once less than a crate is left, the card says how much, such as **0,6 cajas**. With
  nothing left it turns grey and says **Sin stock**. You can sell it all the same: what the customer has in
  the bag is worth more than the record. The stock then goes below zero, and
  [Cierre](#cierre-close-the-day) says so.
- **The till is switched off.** The tablet does not sell. It opens on **Merma** and says **La caja está
  apagada en esta tablet: aquí no se vende.** With waste and stock switched off too, it only says **Tablet
  de Tienda 1 apagada**. Sales charged before are still sent.
- **A price or offer that changed while a tablet was offline:** what the customer paid stands, the sale is
  accepted, and **Cierre** says by how much it differs.
- **A holiday.** The till does not look at the calendar. If a shop sells on a holiday, that day counts as
  an open day for it.
- **A mistake after Cobrar** cannot be undone in the app. Tell the manager.

**Packaged goods** (drinks, tins, jars, eggs) are sold by the unit, on the tab **Envasados**. One tap is one
unit and nothing is weighed: the line on the ticket has **−** and **+**, and an offer such as **2 por 2,80 €**
is worked out on it (three units are **2 por 2,80 € + 1 a 1,50 €**). A card says **uds** when few are left
and **Sin stock** when none is; you can sell it all the same. A price or offer published while a ticket is
open leaves what is on it alone, and the next tap starts a second line.

<p align="center">
  <img src="screenshots/20-packaged.jpg" width="700" alt="The till of Tienda 1 on the tab Envasados: eight packaged goods with their price per unit, the cola marked 2 por 2,80, and on the ticket three colas for 4,30 euros">
</p>

**To switch it off:** **Funciones**, **Envasados por unidades**. No tab and no packaged card is left on the
tills; a ticket that is open ends first. Stock and drafts are kept.

### Otras tiendas (the other shops)

**What it is for.** Seeing what each of the three shops has, and asking another one for crates.

<p align="center">
  <img src="screenshots/08-other-shops.jpg" width="300" alt="Otras tiendas on a phone: for each product the crates and kilos in Tienda 1 and 2, with the word Bajo where less than a crate is left, and s/d for Tienda 3, whose stock is not known; arrows on the other shops ask them for crates">
</p>

1. Tap **Otras tiendas**. The list shows crates, and kilos below them. Your own shop is the grey column.
   What you are short of, and another shop has, comes first.
2. Find the product with the tabs or with **Buscar producto** (find a product). Accents do not matter.
3. Tap the figure of the shop that has it.
4. Choose how many crates with **−** and **+**, up to 50, and tap **Pedir traspaso** (ask for a transfer).
5. The manager gets the request. A few seconds later it is below the list, under **Traspasos pedidos por
   Tienda 1**: **Pendiente** (waiting), then **Aprobado** (approved) or **Rechazado** (rejected). The stock moves
   when it is approved, not before.

| On the screen | What it means |
| --- | --- |
| **Bajo** (low) | Less than one crate is left. |
| **Agotado** (sold out) | Nothing is left. |
| Two arrows on a figure | Tap it to ask that shop for crates. |
| **Borrar** (clear) | Empties the search. |
| **En directo**, or **Se actualiza cada pocos segundos** | The figures change by themselves, at once or every few seconds. |
| **Sin red: puede haber cambiado** (no network: it may have changed) | The figures are the last this tablet saw. |

**Special cases**

- **Stock that is not known** is never shown as stock. A shop that sells on its own scale has **s/d** (no
  figure), or its last count with the day it was made, and no stock on the tiles of its own tablet.
- **Too little stock.** Ask for more than the other shop has and it warns you: **Pides más de lo que tiene
  Tienda 2 (4,845 kg). El encargado no podrá aprobarlo.** You can still send it, but nobody can approve it.
  If that shop's till is off, its stock is not certain, and it says **El encargado decidirá** (the manager
  will decide).
- **No Wi-Fi.** The request is not sent: **No se pudo enviar.** Try again when the network is back.
- **A double tap** sends one request.
- **Switched off.** Without **Stock de otras tiendas** this screen has no key. Without **Traspasos entre
  tiendas** the figures are there, but you cannot tap them.

**Packaged goods** are asked for in whole cases (**caja de 12**). **Contar envasados** (count the packaged
goods), a key on this screen and a row of **Cerrar tienda**, counts them as cases and loose units: for each
product type the cases, **Siguiente**, the loose units, and at the end **Listo**. A row nobody touched is not
sent; **Nada** means none.

### Merma (waste)

**What it is for.** Writing down what is thrown away, so that the stock stays right.

1. Tap **Merma**. A red band says **Merma: toca lo que vas a tirar.** (waste: tap what you throw away).
2. Tap the product's card. A sheet opens: **Se tira:** and the name, with what was noted today.
3. Give the weight: from the scale, typed in kilos, or as a part of a crate (**½ caja**).
4. Tap **Apuntar …** with the weight and the product on it.
5. For ten seconds **Deshacer** (undo) takes it back before it is sent.

Packaged goods are binned by the unit: tap the card, give the units, or a whole case with one key, and
**Apuntar**.

| Key | What it does |
| --- | --- |
| **Merma** | Starts it. A second tap leaves it. |
| **Salir** (leave), in the red band | Back to selling, with nothing recorded. |
| **Apuntar** | Takes that weight off this shop's stock. Nobody is charged. |
| **Deshacer** | Within ten seconds: nothing is sent. |

**Special cases**

- **More than a crate typed in kilos** is asked about once, **¿Seguro?**, so that 350 is not taken for 350 kg.
- **No Wi-Fi.** The entry waits on the tablet and is sent by itself, after the sales.
- **The till is switched off.** Waste still works, from **Cerrar tienda**.
- **Merma is switched off.** There is no key for it.
- **Later than ten seconds** the manager takes it back, in **Cierre**: tap the shop, then **Anular**.

### Precios nuevos (new prices for the scale)

**What it is for.** A shop that charges on its own scale gets no price by itself: somebody keys each one in.
This screen is the list of what has to be keyed in, in figures big enough to read across the counter.

<p align="center">
  <img src="screenshots/17-prices.jpg" width="700" alt="Precios nuevos para la balanza on the tablet of Tienda 3: five products with their scale code, the old price and the new one in large figures, one already ticked, and at the right the instructions and the key Ya están puestos">
</p>

1. Tap **Precios nuevos**, or the row **4 precios nuevos para la balanza**. The number is how many prices wait.
2. Put each price into the scale by hand (into every one, if there are several), and tap its row to tick it.
3. Tap **Ya están puestos** (they are all in). If a row is not ticked, or a price has changed while you were
   typing, it asks first and names them.
4. **Deshacer** (undo), within ten seconds, brings the list back.

- **A price that changes while you type** loses its tick and says what it was: **Ha cambiado: ponía 2,15.** A
  price that changed and came back stays on the list: **Cambió y ha vuelto a 2,15.**
- **The row** is not shown inside a step of **Cerrar tienda**, where it would push what is being counted. It
  is on the list of the evening and on **Tienda cerrada**.
- **Without Wi-Fi** the list works and says how old it is. The confirmation is sent when the network returns.
- **The scale code**, where the shop's scale has one stored, stands before the name. There is no screen yet for
  typing these codes in: the demo's are stored by hand.
- **Huerta changes no scale** and cannot tell whether one was changed. *Confirmed* means that somebody said so.
- **To switch it off:** **Funciones**, **Precios nuevos para la balanza**, shop by shop.

### Ajustes de la balanza (scale settings)

**What it is for.** Connecting the scale of the shop to the tablet, once.

> No real scale has been connected to Huerta so far. Steps 1 and 5 say how it is built to work, not
> what has been tried.

1. Use Chrome or Edge on a computer or a tablet with USB, and plug the scale in. An iPad cannot read one.
2. At the till, tap the gear.
3. Under **Velocidad (baudios)** choose the speed that the scale's manual gives: 2400, 4800, 9600 or 19200.
4. Under **Petición de peso** (asking for the weight) choose **Continuo** if the scale sends its weight all
   the time, or **W + Intro** or **ENQ (05)** if it waits to be asked.
5. Tap **Conectar balanza** (connect the scale) and choose the scale in the list of the browser.
6. Tap **Cerrar** (close). The weight now follows the scale.

| Key | What it does |
| --- | --- |
| **Conectar balanza**, **Desconectar** | Starts and stops reading the scale. |
| **Usar simulador** (use the simulator) | An invented weight, for trying the app. In a shop, a warning then stays on every screen of the till: **SIMULADOR: LOS PESOS SON INVENTADOS.** Never sell with it. |

**Special case.** With **Balanza conectada** switched off, the till does not look for a scale. This page
says **Balanza apagada en Funciones** (switched off in Funciones).

### Cerrar tienda (close the shop)

**What it is for.** The last things of the evening, on the shop's tablet, in one list. The manager reads the
result in [Cierre](#cierre-close-the-day).

<p align="center">
  <img src="screenshots/11-closing-list.jpg" width="700" alt="Cerrar tienda in Tienda 3 before anything is done: under Antes de cerrar la puerta the waste of the day, seven entries, Qué queda Sin hacer and Contar envasados Opcional; under Después de la última venta the scale's total, Sin hacer; at the right Faltan 3 pasos, Terminar and the green key Contar qué queda">
</p>

Tap **Cerrar tienda** on the till. A tablet whose till is switched off opens on it. It can be left and taken up
again at any time; what is done stays done. Without a network it says that what is noted is kept on the tablet, and, where
**Abrir sin red** has not stored this till on it, not to close the screen.

| In the list | What it is | Which shops |
| --- | --- | --- |
| **Merma** | What is thrown away, before the door is shut. | All |
| **Qué queda** | A count of a few products that Huerta picks. | All, where it is switched on |
| **Contar envasados** | A count of the packaged goods, in cases and loose units. It is optional: the row says **Opcional**, is not one of the missing steps, and shows how many this tablet has counted today. Another tablet does not see that. | Where packaged goods are used |
| **Ventas de la balanza** | The total of the shop's own scale, typed from its paper. | A shop that does not charge on the tablet |
| **Contar el dinero** | The money in the drawer against what there should be. | Where counting is switched on |
| **Dinero** | Money taken out of the drawer or put in during the day. A row only on a phone: a tablet has the key at the top of the till. | The same |

The green key leads to the next step. When nothing is missing, the screen says **Tienda cerrada**. **Terminar**
(finish) closes with something missing: it asks once, **¿Terminar así?**, and **Volver** leaves everything as
it was. A closed shop opens its steps again with **Cambiar algo** (change something).

An evening lasts until **06:00** of the next morning: who closes at 00:40 closes yesterday.

#### 1. Merma

The entries of [Merma](#merma-waste). The row shows how many there are today, and the list of them can be read
there. Taking one back after its ten seconds is the manager's.

#### 2. Qué queda (what is left)

**What it is for.** The record says what should be on the shelf. Counting a few products shows what is there,
and in a shop without tickets it is what tells Huerta how fast things go.

<p align="center">
  <img src="screenshots/16-count.jpg" width="700" alt="Qué queda in Tienda 3: eight products, each with the size of its crate and the keys Nada, a quarter, a half, three quarters, one, one and a half, two crates and Más; at the bottom Contar otro and Listo">
</p>

1. Tap **Qué queda**. Count everything of each product, in the shop and in the cold room.
2. One tap per product: **Nada**, **¼**, **½**, **¾**, **1**, **1½** or **2** crates. **Más** takes more
   crates or weighed kilos. **Contar otro** adds a product that is not on the list.
3. Tap **Listo**. The count becomes the stock.

- The screen never shows staff what the record says. If an answer looks very unlikely it asks once,
  **¿Seguro?**, and **Sí, es así** keeps it. The manager sees it marked **Sin confirmar** (not confirmed) or
  **Confirmado en la tienda**.
- Without Wi-Fi it works; the step says **Sin enviar** until it has gone.
- **To switch it off:** **Funciones**, **Qué queda**, shop by shop.

#### 3. Ventas de la balanza (the scale's total)

1. On the scale, print the day's total.
2. Type **Total cobrado** (the total charged, after discounts) from the paper. Two lines on the paper are
   added with **+**: `282,25 + 310,15`. Another scale: **Otra balanza**, or **Hoy no se usó** (not used today).
3. Tap **Apuntar … €**.
4. Say whether the total has been deleted on the scale. Note it on paper before you delete it.

<p align="center">
  <img src="screenshots/12-scale-total.jpg" width="700" alt="The question after typing the scale's total: ¿Este total lleva también lo de ayer? The paper says 1.403,05 euros, yesterday was 726,97, so today is 676,08; the keys answer yes or no with the sum each gives">
</p>

Huerta asks a question only when a figure could be wrong or could hold another day, for example when the
total was not deleted last time. Each answer says what the day then comes to. A day with a total has money and
no sales per product.

The help on the screen says which paper and which lines: print **Gran total** and add all lines under
**Totales modo de pago** with **+**, not the number under **Gran total**. **La primera noche, comprueba con el
papel que es este número** (the first night, check on the paper that this is the number).

> **No scale's paper has been seen.** The help rests on the scale maker's documentation, not on a paper from
> the shops' scales. Nothing here is claimed to work with any particular scale.

**The products, by the manager.** A total is money without products. In **Cierre**, on that shop's evening,
**Añadir productos** takes the lines of the scale's print-out against the sums printed on the same paper,
typed one by one or pasted. With them the stock of that day falls to the gram and the day counts product by
product. Where more than a tenth of the money has no known product the lines are kept and the day stays a
total. A line charged at the price of before is named under **Por revisar**, with that price. What is typed
is kept in the browser until it is saved, and a total corrected afterwards offers the lines again. Staff do
not see this. To switch it off: **Funciones**, **Ventas de la balanza** (the whole step goes with it).

<p align="center">
  <img src="screenshots/21-scale-products.jpg" width="700" alt="Añadir productos on the evening of Tienda 3: the lines of the scale's paper with code, product, weight or units and amount, and beside them the printed total and what is still unexplained">
</p>

#### 4. Contar el dinero (count the drawer)

1. Say what was there at opening, if the tablet does not know it, and the total of the card terminal and of
   Bizum. Where the shop sells on the tablet, Bizum can be left to the tickets. **No lo sé** (I don't know) is
   an answer. What was left the evening before fills in the opening money by itself.
2. Count by notes and coins, or **Escribir el total** (type the total), then **Ver resultado**.
3. Read the sum: what there should be, what there is, and the difference, **Cuadra** (it fits), **Faltan**
   (short) or **Sobran** (over). Up to 1,00 € either way fits: it says **Cuadra** and, if not exactly, the **Diferencia**.
4. Say what stays in the drawer for tomorrow, and save.

<p align="center">
  <img src="screenshots/14-drawer.jpg" width="700" alt="Contar el dinero in Tienda 3: opening money 100,00, taken 676,08, card 338,04, Bizum 24,00 and nothing paid out make 414,04 euros that there should be; 406,64 were counted, so Faltan 7,40 euros">
</p>

A figure nobody knows gives **no verdict**, never a zero; the screen says which one is missing. The same holds
while something the sum rests on is waiting, late or from another day: sales or payments not yet sent, money taken
while you were counting (**Contar otra vez**), or a count made the next day. The drawer's day runs from 06:00
to 06:00. If it is counted more than once, the money counted last stands.

**Another tablet does not answer.** If a second tablet worked in the shop in the last seven days and has said
nothing since the money was counted, it may still hold a sale or a payment. Huerta asks once: **La otra tablet no
contesta desde las 14:10. ¿Se ha usado después?** (has it been used since?)

- **No, después no**: the result is there at once, and that tablet is not asked about again until something of it
  arrives.
- **Sí, se ha usado**: switch it on with a connection for a moment; the result comes by itself.
- The manager has the same question in the shop's evening in **Cierre**, for past days too, and there also **Esa
  tablet ya no se usa** (it is not used any more).
- Once the manager has answered, the shop is not asked any more and cannot change it: only the manager can (**Cambiar
  la respuesta**), or the tablet itself by sending something. **Cierre** says whose answer it is, and what the shop said
  after it, with the time.
- **Whose answer it is** goes by the PIN, never by the tablet’s name: a tablet’s name is not checked, and a till
  where the manager’s PIN was typed answers as the manager for up to 12 hours. Sign out (**Salir**, in the manager’s
  screens) when you have done.

**What came out before stays.** Once a drawer was short or over, the shop's evening in **Cierre** keeps it under **Lo que ha
ido saliendo**, with the time, the amount and what changed it: "A las 22:00 faltaban 50,00 €", "A las 22:10 se cambió la
tarjeta…". What the tablet showed before saving is there too. Only the manager sees it. If the evening does not show a
shortage any more and the manager did not change it himself, **Por revisar** and the night message say so once.

**What was typed, beside what is known.** The drawer goes by the figures that are typed. Where one differs by more than
1 €, the manager is told in the shop's evening, under **Por revisar** and once in the night message, and **Resumen** adds
"pero hay algo que mirar":

- **Card and Bizum,** beside the tablet's tickets: "Tarjeta: apuntado 150,00 €, en los tickets 100,00 €. Así el cajón
  cuadra; sin eso faltan 50,00 €." It may be a wrong key, a refund on the terminal or a sale on the scale. If the shop's
  scale sold too, only what is more than its whole total is told. A shop that sells on its scale alone has no tickets to
  compare. While tickets may still be on their way only the shop's evening says it.
- **The opening money,** in every shop, beside what the evening before left: "Para abrir: apuntado 50,00 €, la noche
  anterior quedaron 100,00 €." Somebody may have taken money out without noting it, or noted it after the count. Nothing is said where nobody knows
  what was left.

The shop does not see it, and it is not said of a figure the manager has saved himself. It goes with the switch **Contar
el dinero**. What it cannot see stands under [Not yet](#not-yet).

> Counting the drawer is **off** in a new installation. **Ask your labour adviser** what staff have to be told
> before you switch it on where they count.

#### Dinero (money in and out)

Tap **Dinero**, choose what it was, type the amount and save.

| Taken out | Put in |
| --- | --- |
| **Proveedor** (a supplier is paid), **Gasto o devolución** (an expense or a refund), **Para el encargado** (for the manager), **Otra salida** (other money out) | **Cambio** (change), **Otra entrada** (other money in) |

A mistake is taken back from the same list. Both lines stay.

## The manager's screens

The app calls whoever runs the shops **Encargado**, the manager. In these three shops that is the
owner. The menu is at the top: **Resumen**, **Descarga**, **Cierre**, **Compra** and the gear
(**Funciones**). **Salir** signs out, and the name **Huerta** leads to the start page.

**Salir** also deletes from that device what the manager's screens had kept there, and so does a till that is opened on it
with a PIN: the takings **Cierre** last showed (its notice that something has changed since you last looked starts anew),
the ticks in **Compra**, and prices or lines of a scale's paper that were typed and not saved. **Save before you leave.**
Sales, entries and changes to an order that wait to be sent are never deleted. If only the session ran out, your PIN
brings you back to all of it.

<p align="center">
  <img src="screenshots/13-dashboard-phone.jpg" width="240" alt="Resumen on a phone: the menu at the top, two requests for crates with the keys Rechazar and Aprobar, and last night's closing of the three shops">
</p>

- **Two marks** mean the same on every screen. **–** is nothing. **s/d** (*sin datos*) is not known: Huerta
  never writes a zero for something it does not know.
- **The figures stand still** while you look at them. **Actualizar** (refresh) brings those of this minute.
- **No Wi-Fi.** These screens need the network, except [**Compra**](#compra-buy-for-tomorrow) with **Abrir sin red** on.
  Without it, **Actualizar** or another screen leads to the page of the browser that says so. Nothing is lost:
  open the screen again when the network is back.

### Resumen (summary)

**What it is for.** Answering requests for crates, and seeing how today is going.

<p align="center">
  <img src="screenshots/10-dashboard.jpg" width="700" alt="Resumen: two requests for crates with the keys Rechazar and Aprobar; last night's closing of the three shops, one line each, Tienda 2 lacking 10,60 euros in its drawer; and today's sales by shop">
</p>

1. Under **Traspasos pendientes** (transfers waiting) each line says who asks whom, and for how many
   crates. Tap **Aprobar** (approve) or **Rechazar** (reject). The answer stays in the line.
2. Under **Hoy** (today) read the sales of each shop and their sum. The table adds the tickets, the
   average ticket, the margin as a share of the sales (**Margen sobre venta, %**), and what the same day of last week brought in.
3. Under **Precios distintos hoy** (other prices today) see what was charged at another price than the
   list's.
4. Once the first shop has closed, one line per shop says whether it has closed and whether its drawer fits.
   Until noon of the next day it still shows what is missing from the evening before.
5. When the shops close, go on with **Cierre del día** and **Compra para mañana**.

| Key | What it does |
| --- | --- |
| **Aprobar** | Moves the crates from one shop's stock to the other's. |
| **Rechazar** | Closes the request. Nothing moves. |
| **Actualizar** | Brings the figures of this minute. |
| **Cierre del día**, **Compra para mañana** | Opens that screen. |
| **Descarga y precios** | Opens the deliveries. It says how many products wait for a price. |
| **Ventas, €**, **Margen, €**, **Tickets** | What the table of the last seven days shows. |

**Special cases**

- **Too little stock.** The approval is refused, with both figures: **Tienda 2 solo tiene 4,8 kg de Aceituna
  Empeltre (1,6 cajas) y se piden 30 kg (10 cajas).** The request goes on waiting, so you can reject it.
- **A double tap,** or an answer that gets lost on the way: tap again if you are not sure. The stock never
  moves twice.
- **No sales yet:** **Todavía no hay ventas hoy.**
- **A holiday:** **Cerrado hoy por Año Nuevo**, with the figures of the last day on which the shops sold.
- **The till of a shop is switched off.** On that day you see what it sold before. From the next day its
  sales are **s/d**, and the sum counts the other shops only.

### Descarga y precios (deliveries and prices)

**What it is for.** Entering what arrived, saying in which shop each crate is, and setting the price.
Nothing from a delivery reaches a till before you publish it.

<p align="center">
  <img src="screenshots/09-unloading.jpg" width="700" alt="Descarga y precios: kiwi first, with its cost of 2,56 euros marked sube 18 %, the earlier cost and date, three keys for the margin, the margin and the price of 3,65 euros that it keeps">
</p>

1. Tap **Escanear facturas** (scan invoices), and take a photo of the supplier's invoice or choose a
   picture or a PDF. Its products appear under **Por publicar** (to be published).
2. Tap **Escanear cajas** (scan crates), and take a photo of the crates you unload. Check the product and
   the number, then tap the shop where they stay. Do it again in the next shop.
3. Look at the price of each product. One that is already on sale **keeps its price**, and the margin beside
   it shows what the new cost does to it. A new one starts at a margin of 35 %. To change it, use a quick
   key, or type the margin or the price. One follows the other.
4. Tap **Publicar precios** (publish the prices). Where every shop charges on the tablet the key says
   **Publicar en las 3 tiendas** (publish in the three shops). Read what will enter each shop, and tap
   **Publicar**. The prices are on the tills at once, and the crates in the stock. A shop that charges on its
   own scale gets them on its list [**Precios nuevos**](#precios-nuevos-new-prices-for-the-scale).

Without an invoice, tap **Añadir a mano** (add by hand). Type the product, its kind, the cost, the weight
in all, the crates for each shop and the price. Then publish it like the others.

**Packaged goods** come by the case. From an invoice, a line shows cases, units per case (asked only if the
paper does not say it) and the price of one unit. By hand, choose **Por unidades** under **Se vende**: the
units per case, what a case costs, the IVA (it must be said: there is no 4 % for them), the cases for each
shop, the price of a unit, an offer if there is one (**2** units for **2,80**) and each shop's minimum. A line
read the wrong way is turned with **Se vende por unidades** or **Se vende por peso**. An offer that would save
nothing is refused, and one that a new price makes useless ends, which the screen says.

<p align="center">
  <img src="screenshots/22-packaged-price.jpg" width="700" alt="Cambiar un precio for the cola: price per unit, minimum per shop, an offer of 2 units for 2,80 euros, and what the tablet and a shop's scale then charge">
</p>

**What it cost last time.** Under a cost that has moved you read **sube 18 %** (up) or **baja 7 %** (down),
and the earlier cost with its date. From 10 % the words are amber. Tap the product's name for the sum: the
cost on the invoice, plus IVA (VAT) and the *recargo de equivalencia* (the surcharge these shops pay), is
what a kilo costs you; what is left up to the price is what you gain. A price below the cost says
**Pierdes … por kilo.** (you lose so much a kilo).

**IVA.** Each product has its rate: 4, 10 or 21 %, and the surcharge that goes with it (0,5, 1,4 or 5,2 %).
Fruit and vegetables have 4 %. For a new product of another kind the screen asks, and until you answer there
is no price and it cannot be published. It also asks when the invoice prints another rate.

**Changing one price with no delivery.** Tap **Cambiar un precio**, pick the product, type the new price or
margin and tap **Cambiar a … €/kg**. The tablets have it at once. No stock and no invoice changes. A shop
whose till is off charges on its own scale, and Huerta does not change that scale.

| Key | What it does |
| --- | --- |
| **20 % oferta**, **35 % normal**, **50 % premium** | Sets that margin. It is counted on the cost with IVA and surcharge. |
| **OFERTA** | Marks the product as an offer on the tills. |
| **Corregir** (correct) | Shows the crates already unloaded. **Deshacer** (undo) takes an unloading back. |
| **Repetir foto**, **Cambiar producto** | After a photo of crates: another photo, or another product. |
| **Publicar precios**, or **Publicar en las 3 tiendas** | Shows the summary. Only **Publicar** in the summary does it. |
| **Cambiar un precio** | One new price, without a delivery. |

**Prices for the scales.** Under **Precios nuevos para las balanzas** the manager sees, for each shop on its
own scale, which prices nobody has confirmed, with the old and the new figure. **Copiar la lista** copies them
as text, to paste into a message. **Resumen** has one line about it, **Precios para las balanzas**.

<p align="center">
  <img src="screenshots/18-price-lists.jpg" width="700" alt="Precios nuevos para las balanzas on Descarga y precios: Tienda 3 has not confirmed five prices; a key Copiar la lista and a table of code, product, old price and new price">
</p>

**Crates left over.** Crates of other days that were never unloaded are listed under **Cajas de otros días
sin descargar**. If you have scanned crates before, tap the line to open it, then a product, and say why it
will not be unloaded: **No llegó** (it never came) or **Error al apuntar** (noted wrongly). **Quitarlas
todas** takes them all off after asking once. None of this changes the stock, and for seven days
**Volver a la lista** brings them back.

**Special cases**

- **Revisar** (check) beside a product: its figures looked wrong when they were read. Compare them with
  the invoice.
- **A price changed meanwhile,** on another device or in another tab: publishing leaves that line waiting and
  says **el precio cambió de … a … €/kg**. The line, scanned or added by hand, then shows the price the
  shops have now, and the one you had typed is dropped.
  Another device does not know this: there a line added by hand still shows its typed price, so look at it
  before you publish.
- **A margin under 15 %** turns red: **Por debajo del 15 %**. The summary names it again. You can publish it
  all the same.
- **Crates that stay in the van.** You can publish before every crate has a shop.
- **No Wi-Fi.** The margins and prices you have typed stay on this device until you publish. Scanning,
  publishing and changing a price need the network.
- **Just after adding by hand or reading an invoice** the key waits a moment, turning, until the new products are
  on the list, so that they are published too.
- **A double tap on Publicar** publishes once.
- **Nothing to do:** **No hay productos por publicar.**
- **In the demo** no photo is really read. Any photo gives an invented answer, and none is kept.

### Cierre (close the day)

**What it is for.** One question: does the day add up? What there was, plus what came in, less what was
sold and thrown away, must be what is left.

<p align="center">
  <img src="screenshots/05-day-close.jpg" width="700" alt="Cierre of Monday 28 December: the kilos of Tienda 1 and 2 add up to the gram; kilos at opening, delivered, sold and thrown away, and what is left; takings of 2.332,86 euros in cash, card, Bizum and the scale of Tienda 3; a row per shop with when it closed and its drawer, Tienda 2 lacking 10,60 euros; and four things to look at">
</p>

1. When the shops have closed, open **Cierre** and read the line under the title. **Cuadra al gramo, según
   lo registrado** means: it adds up to the gram, according to the records. It is said only of shops whose stock
   is known. Of a shop that sells on its own scale the line says **No se sabe el stock de la 3**, also after its
   products are typed in, and **El dinero de la 3 cuadra** when its drawer fits.
2. Read the two sums: the kilos, and the money in cash, card and Bizum. **Por tienda** (by shop) has the
   same for each shop.
3. Go down **Por revisar** (to look at). Each line says what is odd, and why.
4. For one product, look under **Por producto** and tap it. It opens shop by shop.
5. Tap **Ver la compra de mañana** (see what to buy for tomorrow) to go on.

**Envasados** have a sum of their own, in units, and a table **Envasados, en unidades**; kilos and units are
never added together. A sale charged at a price or offer that was no longer the published one is under **Por
revisar**, with what it took and what it would be now.

<p align="center">
  <img src="screenshots/23-cierre-envasados.jpg" width="700" alt="Cierre with the sum of the packaged goods in units, apart from the kilos, and the table Envasados, en unidades">
</p>

**Recuento** (the count) lists what the shops counted in [Qué queda](#2-qué-queda-what-is-left): what the
record held, what was counted, and the difference, worst first. **± Recuento** is the line of those
differences in the sum, so that it still adds up to the gram. A shop that charges on its own scale has no
record to compare with: its lines say **s/d**. **Anular** takes a wrong count back; the line stays, marked.
Counting by crates is rounding, so up to a quarter of a crate is normal. Crates that were there without a price
are part of what there should be, and the line says so (**Registro con 3 cajas sin publicar**); until they are
priced a line of their own keeps the sum adding up.

<p align="center">
  <img src="screenshots/19-recuento.jpg" width="700" alt="Recuento on Cierre: the counted products of Tienda 3, each with its figure and s/d as the difference, and the note that counting by crates rounds">
</p>

**Las tiendas** (the shops) has one row for each: what it took, when it closed (**Cerró**, or **sin cerrar**),
and its drawer: **el dinero cuadra** (the money fits), **faltan 7,40 €**, **sin contar** (not counted). Tap a shop for its evening: each
step, what was thrown away and the sum of the drawer. From there the manager types a total that is missing
(**Apuntar el total**), changes a step, or takes an entry back (**Anular**). What is taken back stays on
record.

<p align="center">
  <img src="screenshots/15-drawer-month.jpg" width="700" alt="Dinero of Tienda 1 in December: what was over and short in the month, what was taken out, and one line per day">
</p>

**Dinero**, the month of a drawer: in the shop's evening tap **Ver el mes**. One line per day with its count
and the money moved; days nobody counted are there as gaps.

| Key | What it does |
| --- | --- |
| The arrows **‹** and **›** | The day before, and the day after. |
| The calendar | Any other day. |
| **Actualizar** | On today's page: brings the figures of this minute. |
| **Ver la compra de mañana** | Opens the buying list. |
| A line with an arrow under **Por revisar** | Opens the screen where it is put right. |
| **Las 3 tiendas**, **Tienda 1**, **Tienda 2**, **Tienda 3** | The products of all the shops together, or of one. |
| The head of a column, on a computer | Sorts the products by it. |
| **CSV** | Saves the products of the day as a file for a spreadsheet. |

What **Por revisar** says most often:

| It says | What is behind it |
| --- | --- |
| **Había 9,875 y se vendieron 10,345. Puede faltar una entrada.** | More was sold than there was, so a delivery was probably not entered. |
| **Había 48,100, se vendieron 27,220 y el recuento quitó 37,600. Comprueba el recuento.** | What was sold was there; a count of **Qué queda** took the figure below zero. |
| **3 cajas descargadas sin publicar.** | Crates without a price do not count as stock yet. Publish them in **Descarga**. |
| **Merma: el 34 % de lo que había.** | A large part was thrown away. Ask what happened. |
| **1 venta a 9,95 €/kg. En la lista, a 9,85.** | It was charged at another price than the list's. |
| **7 productos agotados en alguna tienda** | What ran out, and where. |

**Special cases**

- **Before 06:00** it opens on yesterday, because whoever closes after midnight is still closing that day.
- **Before and after 21:30.** While the shops are open the figures are those of the moment: **Datos hasta
  las 16:51.** The [closing message](#messages-on-telegram-or-whatsapp) goes out at 21:30. A sale that
  arrives later, from a till that was offline, is here and not in the message, and the small print says so.
- **A holiday:** **Cerrado por Navidad. No hay nada que cuadrar.** (closed for Christmas, nothing to add up).
- **No sales yet today:** **Todavía no hay ventas hoy.**
- **A day that ended without a single ticket,** though the shop should have been open. Huerta cannot tell
  whether it stayed shut or sold without the till, so from then on its stock is not known: **No se sabe el
  stock de Tienda 1**. If it did not open, tap **No abrió ese día** (it did not open that day); **Sí abrió** takes
  that back. For this Huerta has to know the days off: set them in [Funciones](#funciones-switches).
- **Sales are missing,** because the shop sold without the till or the till was switched off for a while in
  shop hours. The stock is not known then either. Once the till is on again, tap **Empezar el stock de cero**
  (start the stock from zero). From then on only what arrives and what is sold counts. It asks first, because
  it cannot be undone.
- **The screen speaks for what was recorded.** Only what was counted in **Qué queda** or **Contar envasados** says what is really there.
- **A shop that sells on its scale** has money but no sales per product, so its kilos are not checked. The
  line under the title names the shops whose kilos were checked. Its green check waits until every shop that
  opened has closed.

### Compra (buy for tomorrow)

**What it is for.** How many crates of each product to buy for a day, why, and what that costs. Huerta
proposes and you decide: it never orders anything from anybody.

<p align="center">
  <img src="screenshots/06-buying.jpg" width="700" alt="Compra for Wednesday 30 December: the crates to buy and their cost against a budget, a count of Tienda 2 that cannot be right with the key Anular, the days ahead with Nochevieja and New Year's Day, the list by product and, beside it, one product's figure with its sum">
</p>

1. Open **Compra** in the evening for tomorrow, or in the morning on the way to the market. Without a signal it opens
   again on the phone that has had it open in the last 24 hours, with your ticks. What you change is sent later.
2. Read the sum at the top: what a normal day needs, how much more or less this one does, and the crates
   to buy. The key beside it says what they cost against your budget, such as **Quedan 35,00 €** (35 left) or
   **Te pasas 55,00 €** (55 over).
3. Go through the list. **Motivo** (reason) says why a product differs from the usual order.
4. Tap a product (on a phone, the arrow at the right of its row). **−** and **+** make the number yours. Under it is the sum behind the calculation, with what
   the product cost last time.
5. When the list is as you want it, tap **Dejar el pedido así** (leave the order like this).
6. Take the list along. On a phone, tap the row of each product you have bought: that ticks it, so that one hand is
   enough at the market. The arrow at the right opens its sum. (With **Tu pedido** and **Presupuesto del pedido** both
   off, the box ticks and the name opens the sum.) On paper, tap **Imprimir**.

**The sum to the gram.** Each line of a product's sum is in kilos to the gram, so that you can work it out
yourself; only the last line rounds up to whole crates.

**Saved.** Under the title, **Guardado a las 21:40**; a time of another day says which: **ayer a las 21:40**,
**el lunes a las 21:40**, or the date.

**Envasados.** Packaged goods are not averaged: a shop at or below its minimum gets cases until it is past
it, and the line says why (**Tienda 1: quedan 5 uds, mínimo 6**), however long ago the last delivery was. Where nobody knows what a shop has, it says
**Hace falta contar** and buys nothing for it. Cases are never added to crates: **74 cajas y 3 de
envasados**. A product without a minimum is not listed; one line says how many there are.

**Your numbers stay.** A number you wrote stays on the screen, on paper and in the 04:30 message. When newer
sales would give another one, the row says **Ahora salen 5** (it now comes to 5) and **Por revisar** lists
those rows; it never changes yours. Packaged goods with a number of yours stay on the list also when the shops are over
their minimum by then, and the line says so: **Ya no hace falta por el mínimo**. **Quitar mis cantidades** brings the calculation back, after asking once.

**The budget.** Tap the money key, type the amount (**1.200** is twelve hundred euros) and **Guardar presupuesto**. The next order starts with the
last one, and says so. **Quitar** takes it off this order. Prices are those of your last purchase of each
product, with IVA and surcharge; a product never bought has none, and the total then says it will be higher.

**Your usual order** (**pedido habitual**). In a product's sum, **Cambiar** beside **Pedido habitual del miércoles** sets by hand what you
normally buy that day of the week. **Usar la media** goes back to the average of the last four weeks. A product
bought on fewer than half of those days is listed apart, under **De vez en cuando** (now and then).

**A shop that charges on its own scale** has no tickets. Where a product was counted at closing on two days a
week or more apart, Huerta works out what left the shelf (what there was, plus what came in, less what was
thrown away and what is left) and says **según lo contado en 9 días** (by what was counted over 9 days). The
product's sum shows it, and **Anular** takes a wrong count back. Without counts, the shop gets its part of the
usual order. A figure that holds such a part is called **Estimado**, not **Calculado**.

| What a row can say | What is behind it |
| --- | --- |
| **Uvas de Nochevieja el jueves: el pedido habitual no la cuenta** | Part of the figure is your usual order, which knows nothing of the fiesta. Buy more for that part. Where the fiesta is a whole category's, the category says it once. |
| **En venta desde el sábado: la media aún es baja** | The product is new: the days before it arrived count as days without sales. |
| **Agotado 2 de 7 días** | It ran out, so more would have been sold. |
| **Se acabó en la Tienda 2** | A shop has none left. |
| **Revisa las descargas de la Tienda 3** | The counts say that less than nothing was used: a delivery was noted wrongly. |
| **3 cajas sin publicar** | Crates without a price are not stock yet. |

**A count that cannot be right** (nothing counted where 40 kg should be) is named at the top and in the 04:30
message, with the day of the count. **Anular** takes it back and the order is worked out again. The screen shows the
first two; **Ver los otros** opens the rest.

| Key | What it does |
| --- | --- |
| The calendar | Another day, from today to five days ahead. |
| **Lista**, **Cambios**, **Todos**, **Por revisar**, on a computer | What to buy; what differs from the usual order; every product; what has moved since you wrote. |
| **Buscar o añadir producto** | Finds any product, also one with no figure, to put crates on it. |
| A row, or its box, on a phone | Marks it as bought. The top counts the crates you have, and the phone remembers them. |
| The arrow at the right of a row, on a phone | Opens the product and its sum. |
| **Actualizar** | Works it out again with the figures of this minute. |
| **Imprimir**, **CSV** | The list on paper, or as a file for a spreadsheet. |

**Special cases**

- **Which day opens.** Before 09:00, today. From 09:00 to 12:00 today only if you wrote an order for it.
  After that, the next day on which a shop opens; if that is not tomorrow it says **Mañana no abre ninguna
  tienda: esta compra es para el sábado 2** (no shop opens tomorrow, this order is for Saturday the 2nd).
- **No Wi-Fi at the market.** With the list open, ticking and the sums go on working, and a number you change
  is kept on the phone and sent when the signal returns. With **Abrir sin red** on, the list opens again after the page
  is closed, for 24 hours; with it off, do not close the page.
- **Before and after 21:30.** Until then it counts on what the shops will still sell today: **La cifra
  definitiva, a partir de las 21:30.**
- **A closed day:** **Mañana no hay compra**, with a key to the next list.
- **To switch parts off:** **Funciones**: **Tu pedido** (your numbers, the green key and the written order),
  **Presupuesto del pedido** (every euro on this screen), **Qué queda** (no new counts; those there are still count, and
  one that cannot be right still says so). None of them changes what is worked out. Each is saved apart: with one
  off, what waits on a phone for the other still arrives, and the screen says what was not kept.

### Funciones (switches)

**What it is for.** Switching off what you do not use, for one shop or for all. Nothing is deleted: switched
on again, everything is as it was.

<p align="center">
  <img src="screenshots/07-switches.jpg" width="700" alt="Funciones: a switch for each shop for the till, cash, card, Bizum, the scale and the simulator; the till is off in Tienda 3, which sells on its own scale">
</p>

1. Find the function, or type part of its name in **Buscar función** (find a function).
2. Tap its switch. Some have one for each shop, others one for the three.
3. If that changes the tills or stops something else, the app asks first. It lists what stops (**Deja de
   funcionar**) and, for the till, what goes on (**Sigue funcionando**). Tap **Apagar** (switch off) or
   **Encender** (switch on).
4. The tills follow by themselves in a few seconds, never in the middle of a ticket.

| Key | What it does |
| --- | --- |
| A switch | Green is on, white is off. Grey with the knob at the right is on but waiting for another one, which the row names. |
| **Volver a los ajustes iniciales** | Puts every switch back as it was at the start. It lists what will change first, and **Cambiar** does it. |
| The days under **Días de cierre semanal**, with **Guardar días de cierre** | The days of the week on which each shop does not open. If they open every day, save it with nothing marked. |

**Con cambios** marks what is not as it was at the start. **Cambios recientes** lists the latest changes, when
they were made, and from which device.

Thirty-one functions have a switch:

| Function | For | What it does | What happens when it is off |
| --- | --- | --- | --- |
| **Caja de la tienda** (the till) | Each shop | Charging on the tablet. A new installation starts with it off. | The tablet does not sell. Waste, stock, transfers, deliveries and the manager's screens go on. What the shop sells on its own scale is not in Huerta: its sales and its stock are no longer known, and after a few days **Compra** gives it its part of the usual order. |
| **Cobro en efectivo** (cash) | Each shop | The key **Efectivo**. | The key is gone. While the till is on, one of the three ways of paying must stay on. |
| **Cobro con tarjeta** (card) | Each shop | The key **Tarjeta**. | The same. |
| **Cobro con Bizum** | Each shop | The key **Bizum**. | The same. |
| **Balanza conectada** (scale) | Each shop | Reads the weight of the scale. | The till looks for no scale. While the till is on, this one or the simulator must stay on. |
| **Simulador de balanza** (simulator) | Each shop | An invented weight, for trying the app. Off in a shop, on in the demo. | A tablet that cannot read a scale, such as an iPad, cannot sell. |
| **Ofertas** (offers) | All three | The mark **OFERTA**, the tab **Ofertas**, and on packaged goods offers such as **2 por 2,80 €**. | Nothing is shown as an offer, and packaged goods cost their unit price. The prices stay, and the marks come back with it. |
| **Abrir sin red** (open without a network) | All three | The till and **Compra** open again without a network, with what that device saw last. | They need a network to open, as every other page. What each device kept is deleted the next time it has a network. |
| **Envasados por unidades** (packaged goods) | All three | Selling, counting and buying by the unit. Starts off where no shop charges on the tablet. | No tab, no card, no count and no group in **Compra**. Stock is kept, and drafts wait. |
| **Cerrar tienda** (close the shop) | Each shop | The steps of the evening; the night's message goes with the last shop, at 22:30 at the latest. | No key. Off in all three, the message goes at 21:30. |
| **Qué queda** (the count) | Each shop | Counting a few products at closing, which puts the stock right. Needs **Cerrar tienda**. | No step. Stock and the buying advice go by the record and your usual order. |
| **Precios nuevos para la balanza** (prices for the scale) | Each shop | The list of prices to key in, for a shop that charges on its own scale. | No key and no list. Publishing still says that no scale changes by itself. |
| **Tu pedido** (your order) | All three | The numbers of crates you decide, and your usual order by hand. Needs **Compra para mañana**. | The screen and the message show the calculation. What you wrote is kept. |
| **Presupuesto del pedido** (order budget) | All three | The cost of the order against your budget. Needs **Compra para mañana**. | No euro on the order. The budgets are kept. |
| **Ventas de la balanza** (scale total) | Each shop | The total of each scale of a shop that does not charge on the tablet. Needs **Cerrar tienda**. | A day without a total has no sales data and that shop's money is not checked. |
| **Contar el dinero** (count the drawer) | Each shop | Counting the drawer and noting money in and out. Off in a new installation. Needs **Cerrar tienda**. | No step and no **Dinero**. |
| **Merma** (waste) | Each shop | Recording what is thrown away. | The key is gone. What is thrown away stays in the stock record. |
| **Stock de otras tiendas** | Each shop | The screen **Otras tiendas**. | The key is gone, and asking for crates with it. |
| **Traspasos entre tiendas** (transfers) | Each shop | Asking another shop for crates. | That shop cannot ask. Off in all three, **Resumen** shows no requests. |
| **Último coste y cajas pendientes** | All three | What a product cost last time, beside its price, and the list of crates left over. | Neither is shown. Crates of a delivery can be unloaded for seven days after it is published. |
| **Cambiar un precio** | All three | A new price without a delivery. | The key is gone. Prices change when a delivery is published. |
| **Mantener el precio de venta** | All three | A product on sale starts with the price it has. | A new delivery proposes the cost plus 35 %. |
| **Añadir mercancía a mano** | All three | **Añadir a mano** in **Descarga y precios**. | The key is gone. |
| **Consejo de compra (04:30)** | All three | The buying advice as a message. | No message at 04:30. The screen **Compra** goes on. |
| **Compra para mañana** | All three | The screen **Compra**. | It is in no menu and does not open. The message at 04:30 goes on. |
| **Cierre del día** | All three | The screen **Cierre**. | It is in no menu and does not open. The message at 21:30 goes on. |
| **Informe de cierre (21:30)** | All three | The closing report as a message. | No message at 21:30. The screen **Cierre** goes on. |
| **Aviso de precios distintos** | All three | Points out what was charged at another price than the list's. | It is no longer in **Resumen**, in **Cierre** or in the report. |
| **Avisos por Telegram o WhatsApp** | All three | Every message to the manager, and the answers to them. | No messages, and an answer to an old one does nothing. Requests still wait in **Resumen**. |
| **Escanear facturas** | All three | Reads photos of invoices. | The key is gone. Goods are added by hand. |
| **Escanear cajas (descarga)** | All three | Counts the crates in a photo, and notes in which shop they are. | The key is gone. The crates of an invoice then belong to no shop: publishing sets the prices and adds no stock. |

Five more are always on, because the rest depends on them. They say **No se puede apagar** (cannot be
switched off): **Acceso con PIN**, **Guardar y enviar las ventas** (keeping and sending the sales), **Registro del
stock** (the stock record), **IVA de cada producto** (each product's IVA rate) and **Menú de funciones** (this
screen).

**Special cases**

- **A till in the middle of a sale** finishes its ticket first. Sales that wait on a tablet are always
  accepted, even when its till is off by then.
- **One needs another.** A switch that waits for something says so: **Necesita la caja, apagada en la Tienda
  3.** If both have to go on, the app lists them before you confirm.
- **Two people at once.** If somebody has changed a switch in the meantime, yours is not saved: **Las
  funciones han cambiado en otro dispositivo.** Look again, and repeat it.

## Messages on Telegram or WhatsApp

**What they are for.** The manager hears about three things without opening the app, and can answer one of
them.

> No message has been sent so far. That needs an account with Telegram or Twilio, and none has been set up.
> The demo sends none either. The words below are those the app writes.

| When | What it says | What to do |
| --- | --- | --- |
| A shop asks for crates | **Tienda 1 pide 2 cajas de Canónigos a Tienda 2**, what that shop has, and a warning if it has less. | Tap **✅ Aprobar** or **❌ Rechazar**. On WhatsApp you may have to write **APROBAR** or **RECHAZAR** and the code in the message. |
| When the last shop has closed, between 21:30 and 22:30 | **Cierre** and the date: which shops have closed, their money, drawer and waste; for each product, what each shop sold and what is left; other prices than the list's. A shop that closes later sends one short message. | Read it. **Cierre** has the rest. |
| At 04:30, before the market | **Compras** and the date: the products that differ from the usual order, and why. If you wrote an order, **Tu pedido para hoy**: all of it, with its cost, and the counts that cannot be right. | Buy. **Compra** has the whole list. |

**Special cases**

- **Answered twice:** **Este traspaso ya estaba aprobado; no se ha vuelto a mover stock.**
- **Too little stock:** nothing is approved, and the answer says what the shop has.
- **A day with no sales:** **Sin ventas hoy.** For a shop whose till is off: **sin caja, no se sabe lo que
  vendió.**
- **A holiday:** at 04:30 it says **Hoy cerrado** and recommends nothing. Before a closed day it says when that
  is, and if it is the next one, for how many days more to buy.
- **Switched off** in **Funciones:** nothing is sent, and an answer to an old message says that nothing was
  done.

## Not yet

What Huerta does not do, and what nobody has tried. The [README](../README.md#status) keeps the full list.

- **Packaged goods have run with invented goods only.** The invoice reader has not seen a drinks invoice, and
  three units cost 4,30 € on the tablet and 4,20 € on a scale that charges 1,40 € from two units on.
- **Fruit sold by the piece** (a lettuce, a pineapple) is still sold by weight.

- **It is not in use in the shops.** So far it has only run with invented data, on the developer's computer
  and as the online demo. The database and the server of the shops are not set up.
- **No real scale has been connected.** Every weight so far came from the simulator.
- **No scale's paper has been seen.** The total of the scale is typed from it, and which line of it is the
  right one has not been checked.
- **The drawer can still give a wrong difference** until these reconnect: a tablet used without a network
  after somebody answered that it was not used, a tablet that has delivered nothing for seven days, and a card
  payment taken on a tablet that is offline, after the count. **Count after the last customer.**
- **What Huerta cannot see in a drawer.** A cash sale charged with the card key, whose money is kept: only the card
  terminal's own paper shows it, so compare that paper with the total now and then. Whatever is done on a tablet opened
  with the manager's PIN counts as the manager's. And up to 1 € a day is taken for a drawer that fits.
- **A count taken back can leave an old evening as it was.** Where crates in that count got their price later, that past
  evening goes on showing the kilos of the count; today's stock is right.
- **Crates lost by an older version are not all given back.** Crates that were counted, then **Empezar de cero**, then
  priced come back with the update, but not if that count had been taken back before it. Count that product once.
- **Closing a shop and counting a drawer have not been tried in a shop.** Ask the labour adviser before
  counting the drawer with staff.
- **No invoice or crate has been read from a real photo, and no message has been sent.** The accounts for
  that have not been used.
- **The night's message and the one of 04:30** have never been really sent.
- **There are no barcodes.** A packaged good is tapped by its card, and fruit and vegetables are sold by weight.
- **It prints no receipt,** and it is not connected to a card terminal or to Bizum.
- **Charging on a tablet needs an answer first,** from the metrology office about selling by weight, and from
  the accountant about receipts. The app says so when a till is switched on. Nothing has been certified.
- **A sale that is charged cannot be taken back.** Waste can be taken back by the one who noted it for ten
  seconds, and later by the manager. The stock is put right by counting (**Qué queda**, **Contar envasados**)
  or started from zero; no figure of it is typed over by hand.
- **A wrong IVA rate is corrected with the next delivery,** not before. Sales until then keep the rate they
  had. Goods bought from a grower who charges a compensation instead of the surcharge are not handled.
- **The holidays are known until 31 December 2027.** Somebody has to add the next ones.
- **The screens are in Spanish only.** The demo adds a line in English to each.
