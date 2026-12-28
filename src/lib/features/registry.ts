import type { PaymentMethod, ShopId } from "@/lib/contracts";

/**
 * Every feature the owner sees in "Funciones" (/admin/ajustes), declared once. Client-safe.
 *
 * Adding a feature = one entry here plus its call sites:
 *   server:  await requireFeature("my_key", shopId)   src/lib/features/server.ts
 *   client:  useFeature("my_key")                     src/lib/features/client.tsx
 * The menu, the storage, the tills and the change history pick it up with no other change.
 *
 * Keys are stored in the database: never rename one. `defaultOn` keeps the behaviour the
 * app had before the switch existed, with two exceptions: the scale simulator is off, so a
 * real till never charges an invented weight, and the till is off in a new installation,
 * until metrology and the gestor confirm it (an installation that was already selling keeps
 * it on: see the migration). The demos differ, see `demoShops`. `description` is one plain
 * sentence in Spanish: what the feature does and what happens when it is off.
 */

export const FEATURE_GROUPS = [
  { id: "caja", label: "Caja" },
  { id: "existencias", label: "Existencias" },
  { id: "compras", label: "Compras" },
  { id: "informes", label: "Cierre e informes" },
  { id: "avisos", label: "Avisos" },
  { id: "ia", label: "Fotos" },
] as const;

export type FeatureGroup = (typeof FEATURE_GROUPS)[number]["id"];

/**
 * Features of which at least one must stay on in a shop while `whileOn` is on there: a till
 * needs a way to be paid and a weight to sell. With the till off nothing is required.
 */
export const KEEP_ONE = {
  payment: {
    whileOn: "till",
    code: "LAST_PAYMENT_METHOD",
    reason: "Con la caja encendida hace falta al menos una forma de pago: enciende otra antes o apaga la caja.",
  },
  weighing: {
    whileOn: "till",
    code: "LAST_WEIGHING_SOURCE",
    reason: "Con la caja encendida hace falta la balanza o el simulador para vender: enciende el otro antes o apaga la caja.",
  },
} as const;

export type KeepOneRule = keyof typeof KEEP_ONE;

export interface FeatureSpec<K extends string = string> {
  name: string;
  description: string;
  group: FeatureGroup;
  defaultOn: boolean;
  /** The owner switches it shop by shop. */
  perShop: boolean;
  /** Features that must be on (in the same shop) for this one to work. */
  requires?: readonly K[];
  /** Set for the features that are always on: why. */
  locked?: string;
  /** It changes what the tills show or do: the menu asks before applying. */
  affectsTills?: boolean;
  /** An extra consequence the menu spells out before switching it off. */
  offWarning?: string;
  /** The same, before switching it on. */
  onWarning?: string;
  /** The shops where it is on by default in the local demo, whatever `defaultOn` says (the public one: supabase/demo/catalogue.sql). */
  demoShops?: readonly ShopId[];
  /** What it counts as when the switches cannot be read and none were ever received. */
  onWhenUnknown?: boolean;
  /** Has a confirmation of its own: never switched on as part of switching something else. */
  askedAlone?: boolean;
  /** Switching it off leaves these working: the confirmation names the ones that are on. */
  keepsWorking?: readonly K[];
  keepOne?: KeepOneRule;
}

const definitions = {
  // ---- Caja ----------------------------------------------------------------
  till: {
    name: "Caja de la tienda",
    description: "La venta en la tablet de la tienda; apagada, la tablet no vende pero sigue con la merma y el stock, y las ventas ya cobradas se envían igual.",
    group: "caja",
    defaultOn: false,
    demoShops: [1, 2],
    // A failure must never stop a sale.
    onWhenUnknown: true,
    askedAlone: true,
    perShop: true,
    affectsTills: true,
    onWarning: "Antes de cobrar en la tablet, confirma con metrología (género al peso) y con tu gestor (tickets).",
    offWarning:
      "Quien esté cobrando termina su ticket antes. Lo que vendas en tus balanzas no queda en Huerta: el stock no baja con esas ventas, el informe de cierre no las verá y el consejo de compra pedirá de menos para esa tienda.",
    keepsWorking: [
      "waste",
      "other_shop_stock",
      "transfers",
      "invoice_scan",
      "crate_scan",
      "manual_items",
      "day_close",
      "tomorrow_buying",
      "buying_advice",
      "nightly_report",
    ],
  },
  payment_cash: {
    name: "Cobro en efectivo",
    description: "Permite cobrar en efectivo; apagado, la caja no ofrece «Efectivo».",
    group: "caja",
    defaultOn: true,
    perShop: true,
    requires: ["till"],
    affectsTills: true,
    keepOne: "payment",
  },
  payment_card: {
    name: "Cobro con tarjeta",
    description: "Permite marcar una venta como pagada con tarjeta; apagado, la caja no ofrece «Tarjeta».",
    group: "caja",
    defaultOn: true,
    perShop: true,
    requires: ["till"],
    affectsTills: true,
    keepOne: "payment",
  },
  payment_bizum: {
    name: "Cobro con Bizum",
    description: "Permite marcar una venta como pagada con Bizum; apagado, la caja no ofrece «Bizum».",
    group: "caja",
    defaultOn: true,
    perShop: true,
    requires: ["till"],
    affectsTills: true,
    keepOne: "payment",
  },
  scale: {
    name: "Balanza conectada",
    description: "Lee el peso de la balanza USB; apagada, la tablet no la busca, y la merma se puede escribir a mano.",
    group: "caja",
    defaultOn: true,
    perShop: true,
    affectsTills: true,
    keepOne: "weighing",
  },
  scale_simulator: {
    name: "Simulador de balanza",
    description: "Deja poner un peso inventado con un control deslizante, para pruebas; apagado, para vender solo vale el peso de la balanza.",
    group: "caja",
    defaultOn: false,
    demoShops: [1, 2, 3],
    perShop: true,
    affectsTills: true,
    onWarning: "Las ventas hechas con el simulador usan pesos inventados: no lo enciendas para cobrar a clientes.",
    offWarning: "Una tablet sin USB para la balanza (por ejemplo, un iPad) no podrá vender.",
    keepOne: "weighing",
  },
  offers: {
    name: "Ofertas",
    description: "Marca productos en oferta y enseña la pestaña «Ofertas»; apagadas, no se ven ni se marcan, y las marcas guardadas vuelven al encenderlas.",
    group: "caja",
    defaultOn: true,
    perShop: false,
    affectsTills: true,
  },
  pin_access: {
    name: "Acceso con PIN",
    description: "Pide el PIN del encargado o de la tienda antes de abrir las cajas o las pantallas del encargado.",
    group: "caja",
    defaultOn: true,
    perShop: false,
    locked: "Siempre activo: sin PIN cualquiera podría cobrar, ver las ventas o cambiar precios.",
  },
  sales_sync: {
    name: "Guardar y enviar las ventas",
    description: "Guarda cada venta en la tablet y la envía sola al servidor cuando hay conexión.",
    group: "caja",
    defaultOn: true,
    perShop: false,
    locked: "Siempre activo: si se apagara se perderían ventas ya cobradas.",
  },

  // ---- Existencias ---------------------------------------------------------
  waste: {
    name: "Merma",
    description: "Apunta lo que se tira y lo descuenta del stock; apagada, la tablet no deja apuntar merma.",
    group: "existencias",
    defaultOn: true,
    perShop: true,
    affectsTills: true,
  },
  other_shop_stock: {
    name: "Stock de otras tiendas",
    description: "Enseña en la tablet las existencias de las tres tiendas; apagado, la tablet no ve el stock de las demás.",
    group: "existencias",
    defaultOn: true,
    perShop: true,
    affectsTills: true,
  },
  transfers: {
    name: "Traspasos entre tiendas",
    description: "Deja pedir cajas a otra tienda con la aprobación del encargado; apagados, la tablet no puede pedirlas y los pedidos hechos se guardan.",
    group: "existencias",
    defaultOn: true,
    perShop: true,
    requires: ["other_shop_stock"],
    affectsTills: true,
  },
  stock_ledger: {
    name: "Registro de existencias",
    description: "Apunta cada entrada, venta, traspaso y merma, y el stock es su suma.",
    group: "existencias",
    defaultOn: true,
    perShop: false,
    locked: "Siempre activo: sin el registro no se sabe cuánto queda en cada tienda.",
  },

  // ---- Compras -------------------------------------------------------------
  manual_items: {
    name: "Añadir mercancía a mano",
    description: "Da de alta mercancía sin factura desde «Descarga»; apagado, ese botón desaparece.",
    group: "compras",
    defaultOn: true,
    perShop: false,
  },
  buying_advice: {
    name: "Consejo de compra (04:30)",
    description: "Dice cada madrugada cuántas cajas comprar de cada producto; apagado, no se calcula ni se envía.",
    group: "compras",
    defaultOn: true,
    perShop: false,
    requires: ["owner_messages"],
  },
  tomorrow_buying: {
    name: "Compra para mañana",
    description: "Enseña en pantalla lo que conviene comprar para mañana; apagada, esa pantalla no se puede abrir.",
    group: "compras",
    defaultOn: true,
    perShop: false,
  },

  // ---- Cierre e informes ---------------------------------------------------
  day_close: {
    name: "Cierre del día",
    description: "Comprueba al cerrar que el stock y las ventas del día cuadran; apagado, esa pantalla no se puede abrir.",
    group: "informes",
    defaultOn: true,
    perShop: false,
  },
  nightly_report: {
    name: "Informe de cierre (21:30)",
    description: "Envía cada noche las ventas, el margen, la merma y lo que queda; apagado, no se envía.",
    group: "informes",
    defaultOn: true,
    perShop: false,
    requires: ["owner_messages"],
  },
  price_mismatch: {
    name: "Aviso de precios distintos",
    description: "Señala en el resumen y en el informe lo cobrado a un precio distinto del de la lista; apagado, no se muestra, aunque se sigue guardando.",
    group: "informes",
    defaultOn: true,
    perShop: false,
  },
  feature_menu: {
    name: "Menú de funciones",
    description: "Esta pantalla, donde se enciende y se apaga cada función.",
    group: "informes",
    defaultOn: true,
    perShop: false,
    locked: "Siempre activo: si se apagara no habría forma de volver a encender nada.",
  },

  // ---- Avisos --------------------------------------------------------------
  owner_messages: {
    name: "Avisos por Telegram o WhatsApp",
    description: "Manda al encargado los traspasos, el informe y el consejo, y acepta sus respuestas; apagados, no se envía ni se aprueba nada por mensaje.",
    group: "avisos",
    defaultOn: true,
    perShop: false,
  },

  // ---- IA ------------------------------------------------------------------
  invoice_scan: {
    name: "Escanear facturas",
    description: "Lee las fotos de las facturas y prepara los productos; apagado, no se pueden escanear facturas.",
    group: "ia",
    defaultOn: true,
    perShop: false,
  },
  crate_scan: {
    name: "Escanear cajas (descarga)",
    description: "Cuenta las cajas de una foto y las reparte en la tienda donde se bajan; apagado, las cajas de una factura no se reparten entre tiendas.",
    group: "ia",
    defaultOn: true,
    perShop: false,
    offWarning: "Sin repartir las cajas, al publicar los precios no entra stock en ninguna tienda.",
  },
} as const satisfies Record<string, FeatureSpec>;

export type FeatureKey = keyof typeof definitions;

export const FEATURES: Readonly<Record<FeatureKey, FeatureSpec<FeatureKey>>> = definitions;

/** Registry order: the order of the menu. */
export const FEATURE_KEYS = Object.keys(definitions) as FeatureKey[];

export function isFeatureKey(key: unknown): key is FeatureKey {
  return typeof key === "string" && Object.hasOwn(definitions, key);
}

/** The switch of each payment method: a new method does not compile until it has one. */
export const PAYMENT_FEATURE: Readonly<Record<PaymentMethod, FeatureKey>> = {
  cash: "payment_cash",
  card: "payment_card",
  bizum: "payment_bizum",
};
