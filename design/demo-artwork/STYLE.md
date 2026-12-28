# Huerta product artwork: style guide

A Spanish crate label: one flat ground, one big piece of produce, a few inks, printed a little roughly. Draw what a greengrocer would recognise, not a generic icon.

## Frame and crop
- 800x600. The till shows it about 175px wide, so anything under 8px (1.7px on screen) is texture, not information.
- The price card covers the lower left: x < 515, y > 400; the OFERTA card reaches up to y > 315. Keep what identifies the product above or to the right.
- Crop boldly. The subject sits upper right and may run off the top and right edges. Corners are rounded (about 35px).
- One hero, plus one "tell" beside it (cut face, open pod, blossom, stalk), usually lower right.

## Ink
- Colours come from `lib/inks.mjs` only. New ink: append it on its own line at the end.
- One flat ground per picture. Never near-black (the price card is #1F2623).
- **Tiles that touch never share a ground.** The till sorts by name, has tabs by category (with one combined "Secos y otros"), hides out-of-season products and fits 2 to 8 columns, so a new product has many possible neighbours: check every month's order, not only the full list.
- No green produce on a green ground and no red on red, even if the edge just separates.
- **Never a yellow or amber ground, or anything near one** (oro, paja, limon, ocre, arcilla, cream, canela, cuero, naranja, oliva, lima, brote): yellow means OFERTA and nothing else. `print()` refuses such a ground. Those inks are still for the produce itself.
- Choose the ground by brightness first: subject and ground must still separate in greyscale (sold-out tiles are grey). Orange on lilac failed; orange on pale lavender passed.

## Light, shade, edges
- Light comes from the upper left.
- Shade is a second flat plate: fill the body in the shade ink, then lay the lit shape on it, offset up and left, inside a clip (`inside()`).
- Highlight is `glint()`, a crescent of dots on the lit side. In a groove or dimple the lower-right wall catches the light.
- No gradients, outlines, strokes, glossy streaks, faces or lettering.
- Every picture goes through `print()`, which adds the rough edge, ink mottle, paper flecks and bleed. Do not add your own.
- Lines are tapered filled shapes (`brush()`), at least 5px wide. Leaves use `foliage()` or `leaf()` + `veins()`.

## Dots
- `dots()` for skin texture, 1.5 to 5px, denser towards the shade, always clipped with `inside()` or they spill onto the ground.
- Keep dot colour close to the skin colour. Large dark dots read as rot or chocolate chips.

## Telling varieties apart
In this order, and never by colour alone:
1. **Real shape**: long neck, flat disc, ribbed shoulders, beak, waist.
2. **A part only that one shows**: navel, calyx, vine, root, cut face, husk.
3. **Arrangement**: single, pair, hand, bunch on a stem, scoop, sack, bowl, paper cone, open pod. Do not give two similar things the same arrangement.
4. **Ground**: look-alikes, and alphabetical neighbours in the same category, get different grounds with different brightness.

## Mistakes already made here
- One bright comma of highlight on each grape: glass beads.
- Dark dots inside an apple's blush: a bruise. A yellow core: a fried egg.
- A white oval on an almond: egg or garlic. Big pits on its shell: a cookie.
- A pale stroke in a potato eye: a slashed bread roll. Dark eyes: chocolate chips.
- An even mesh on a walnut: a pineapple. Regular zig-zags: lightning.
- A bright ridge above a groove: looks raised, not sunk.
- A pinched outline on a potato: a peanut.
- A sawtooth rim on peel: a cupcake or cracked egg.
- Many dots on a banana crown: disease.
- The telling part hidden behind the price card (check with the tall OFERTA card).
- A kidney bean hollow on both sides: a peanut. Rounded shading on a lentil: a peppercorn.
- A dark round centre on a disc: a doughnut. An open pointed slit: an eye.
- A dark rim round every scale: a pine cone. Identical rosettes with yellow hearts: clover.
- Spiky leaves tied with a red band: holly. Identical pale stalks on two dark grounds: the same vegetable.
- A cluster of white glint dots on a tomato: a sprig of flowers. A sharp zig-zag where green turns red: a jester's collar.
- Rhizome fingers spread evenly round a centre: a starfish. A lumpy tuber with a stalk stub and toes: a paw.
- A clean yellow ring on a cut potato: a boiled egg.
- An oval patch of yellow on a red fruit: a window cut into mango flesh. Light on a round fruit is a slim crescent.
- Pointed, curved, striped pods: chillies or peppers. Green beans are long, straight, even and matt.
- Dark brown walnut kernels: chocolate. Keep them golden with fine folds.
- Thin blades tied with a band: chives. Lines down a white bulb: garlic. Freckled beans with no dark edge: one speckled mass.

## Files and checks
- One layout for the whole set: every picture is `art/<name>.mjs`, shared helpers are in `lib/`, and `build.mjs` draws them all.
- `art/<name>.mjs` exports `{ ground, draw(random) }` through a named const (`const art = {...}; export default art;`), or lint fails.
- Name: the product in lower case, no accents, ñ as n, spaces as hyphens (`castana`, `aceituna-alinada`).
- `node design/demo-artwork/build.mjs --only a,b` writes `public/demo/products/<name>.webp`, 800x600, under 60 kB.
- `npx eslint --max-warnings 0 design/demo-artwork`.
- Twelve of these also appear large on the start page: after changing one, run `node design/demo-artwork/entrance-pictures.mjs`.
- Look at each picture at 175px wide, in greyscale, and with a price card on it. If it is not good enough, leave it out and say so.
- `lib/` and `build.mjs` are shared: many pictures depend on each helper, so leave existing behaviour alone.
- Any `NaN` in a picture means a shape is silently missing; `build.mjs` now fails on it. Spread only plain points from `place()` into `oval()`.
- Dry goods each need their own arrangement: sack, scoop, dish and cone are in `lib/pantry.mjs`, pods in `lib/pods.mjs`, beans in `lib/pulses.mjs`. The two-plate body and small parts are in `lib/veg.mjs` and `lib/fruit.mjs`.
