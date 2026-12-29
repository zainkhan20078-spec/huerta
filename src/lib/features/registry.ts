import type { PaymentMethod } from "@/lib/contracts";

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
 * it on: see the migration). The demos store defaults of their own in their databases
 * (supabase/seed.sql, supabase/demo/catalogue.sql). `description` is one short
 * sentence in Spanish: what the feature does. The menu says once, for all of them, that what is
 * switched off stops and nothing is deleted.
 */

export const FEATURE_GROUPS = [
  { id: "caja", label: "Caja" },
  { id: "cerrar", label: "Cerrar tienda" },
  { id: "stock", label: "Stock" },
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
  /** Set for the features that are always on: what would happen without them. */
  locked?: string;
  /** How the ones that need this one name it: "Necesita la caja, apagada en la Tienda 3." */
  neededAs?: { name: string; off: string };
  /** It changes what the tills show or do: the menu asks before applying. */
  affectsTills?: boolean;
  /** An extra consequence the menu spells out before switching it off. */
  offWarning?: string;
  /** The same, before switching it on. */
  onWarning?: string;
  /** What it counts as when the switches cannot be read and none were ever received. */
  onWhenUnknown?: boolean;
  /** Has a confirmation of its own: never switched on as part of switching something else. */
  askedAlone?: boolean;
  /** Switching it off leaves these working: the confirmation names the ones that are on. */
  keepsWorking?: readonly K[];
  keepOne?: KeepOneRule;
  /**
   * Agreed, not finished: it counts as off whatever is stored, and the menu leaves it out. Whoever
   * finishes the feature removes this line in the same change.
   */
  pending?: true;
}

const definitions = {
  // ---- Caja ----------------------------------------------------------------
  till: {
    name: "Caja de la tienda",
    description: "Cobrar en la tablet; sin ella siguen la merma y el stock.",
    group: "caja",
    defaultOn: false,
    neededAs: { name: "la caja", off: "apagada" },
    // A failure must never stop a sale.
    onWhenUnknown: true,
    askedAlone: true,
    perShop: true,
    affectsTills: true,
    onWarning: "Antes de cobrar en la tablet, confirma con metrología (género al peso) y con tu gestor (tickets).",
    offWarning:
      "Quien esté cobrando termina su ticket antes. Lo que vendas en tus balanzas no queda en Huerta: el cierre no verá esas ventas, dejará de saberse el stock de la tienda y la compra irá para ella con tu pedido habitual.",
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
    description: "La caja ofrece «Efectivo».",
    group: "caja",
    defaultOn: true,
    perShop: true,
    requires: ["till"],
    affectsTills: true,
    keepOne: "payment",
  },
  payment_card: {
    name: "Cobro con tarjeta",
    description: "La caja ofrece «Tarjeta».",
    group: "caja",
    defaultOn: true,
    perShop: true,
    requires: ["till"],
    affectsTills: true,
    keepOne: "payment",
  },
  payment_bizum: {
    name: "Cobro con Bizum",
    description: "La caja ofrece «Bizum».",
    group: "caja",
    defaultOn: true,
    perShop: true,
    requires: ["till"],
    affectsTills: true,
    keepOne: "payment",
  },
  scale: {
    name: "Balanza conectada",
    description: "Lee el peso de la balanza USB; sin ella la merma se escribe a mano.",
    group: "caja",
    defaultOn: true,
    perShop: true,
    affectsTills: true,
    keepOne: "weighing",
  },
  scale_simulator: {
    name: "Simulador de balanza",
    description: "Pone un peso inventado con un control deslizante, solo para pruebas.",
    group: "caja",
    defaultOn: false,
    perShop: true,
    affectsTills: true,
    onWarning: "Las ventas hechas con el simulador usan pesos inventados: no lo enciendas para cobrar a clientes.",
    offWarning: "Una tablet sin USB para la balanza (por ejemplo, un iPad) no podrá vender.",
    keepOne: "weighing",
  },
  offers: {
    name: "Ofertas",
    description: "Marca ofertas y las reúne en «Ofertas»; en los envasados, también «2 por 2,80 €».",
    group: "caja",
    defaultOn: true,
    perShop: false,
    affectsTills: true,
  },
  close_shop: {
    name: "Cerrar tienda",
    description: "Los pasos del cierre; el informe sale con la última tienda, como tarde a las 22:30.",
    offWarning: "Apagado en todas las tiendas, el informe de la noche sale a las 21:30.",
    group: "cerrar",
    neededAs: { name: "«Cerrar tienda»", off: "apagada" },
    defaultOn: true,
    perShop: true,
    affectsTills: true,
  },
  scale_sales: {
    name: "Ventas de la balanza",
    description: "Al cerrar, apunta el total de cada balanza de una tienda que no cobra en la tablet.",
    offWarning: "Los días sin total quedan sin datos de ventas, y el dinero de esa tienda sin comprobar.",
    group: "cerrar",
    requires: ["close_shop"],
    defaultOn: true,
    perShop: true,
    affectsTills: true,
  },
  cash_count: {
    name: "Contar el dinero",
    description: "Al cerrar se cuenta el dinero y se ve si cuadra.",
    group: "cerrar",
    requires: ["close_shop"],
    onWarning: "Antes de contar el dinero con empleados, pregunta a tu asesor laboral qué hay que decirles.",
    defaultOn: false,
    perShop: true,
    affectsTills: true,
  },
  offline_pages: {
    name: "Abrir sin red",
    description: "Sin red, la caja y «Compra» se abren con lo último que vio ese aparato.",
    group: "caja",
    defaultOn: true,
    perShop: false,
    affectsTills: true,
    offWarning: "Lo guardado en cada aparato se borra la próxima vez que tenga red. Una tablet que se reinicie sin red no podrá vender.",
  },
  scale_price_list: {
    name: "Precios nuevos para la balanza",
    description: "Enseña en la tablet los precios que faltan por poner en la balanza.",
    group: "caja",
    defaultOn: true,
    perShop: true,
    affectsTills: true,
  },
  pin_access: {
    name: "Acceso con PIN",
    description: "Pide el PIN antes de abrir una caja o las pantallas del encargado.",
    group: "caja",
    defaultOn: true,
    perShop: false,
    locked: "Sin PIN cualquiera podría cobrar, ver las ventas o cambiar precios.",
  },
  sales_sync: {
    name: "Guardar y enviar las ventas",
    description: "Guarda en la tablet cada venta y cada apunte, y los envía cuando hay conexión.",
    group: "caja",
    defaultOn: true,
    perShop: false,
    locked: "Sin esto se perderían ventas ya cobradas.",
  },

  // ---- Stock ---------------------------------------------------------------
  waste: {
    name: "Merma",
    description: "Apunta lo que se tira y lo descuenta del stock.",
    group: "stock",
    defaultOn: true,
    perShop: true,
    affectsTills: true,
  },
  other_shop_stock: {
    name: "Stock de otras tiendas",
    description: "Enseña en la tablet el stock de las tres tiendas.",
    group: "stock",
    neededAs: { name: "el stock de otras tiendas", off: "apagado" },
    defaultOn: true,
    perShop: true,
    affectsTills: true,
  },
  transfers: {
    name: "Traspasos entre tiendas",
    description: "Pedir cajas a otra tienda, con la aprobación del encargado.",
    group: "stock",
    defaultOn: true,
    perShop: true,
    requires: ["other_shop_stock"],
    affectsTills: true,
  },
  shelf_count: {
    name: "Qué queda",
    description: "Al cerrar, cuenta unos pocos productos y corrige el stock.",
    group: "cerrar",
    requires: ["close_shop"],
    defaultOn: true,
    perShop: true,
    affectsTills: true,
  },
  packaged_goods: {
    name: "Envasados por unidades",
    description: "Vende, cuenta y compra por unidades lo que no se pesa: bebidas, conservas, tarros.",
    offWarning: "Con la caja encendida, los envasados no se podrán cobrar en la tablet.",
    group: "stock",
    defaultOn: true,
    perShop: false,
    affectsTills: true,
  },
  stock_ledger: {
    name: "Registro del stock",
    description: "Apunta cada entrada, venta, traspaso y merma: el stock es su suma.",
    group: "stock",
    defaultOn: true,
    perShop: false,
    locked: "Sin él no se sabe cuánto queda en cada tienda.",
  },

  // ---- Compras -------------------------------------------------------------
  manual_items: {
    name: "Añadir mercancía a mano",
    description: "Da de alta mercancía sin factura en «Descarga y precios».",
    group: "compras",
    defaultOn: true,
    perShop: false,
  },
  buying_advice: {
    name: "Consejo de compra (04:30)",
    description: "Dice cada madrugada cuántas cajas comprar de cada producto.",
    group: "compras",
    defaultOn: true,
    perShop: false,
    requires: ["owner_messages"],
  },
  tomorrow_buying: {
    name: "Compra para mañana",
    description: "La pantalla «Compra»: cuántas cajas pedir de cada producto y por qué.",
    group: "compras",
    defaultOn: true,
    perShop: false,
    neededAs: { name: "«Compra para mañana»", off: "apagada" },
  },

  purchase_check: {
    name: "Último coste y cajas pendientes",
    description: "Al poner precio, lo que costó la última vez; y las cajas que faltan, hasta que las quites.",
    group: "compras",
    defaultOn: true,
    perShop: false,
  },
  product_tax: {
    name: "IVA de cada producto",
    description: "Suma al coste el IVA y el recargo de cada producto: 4, 10 o 21 %.",
    group: "compras",
    defaultOn: true,
    perShop: false,
    locked: "Sin él, el margen de lo que no lleva el 4 % saldría mal.",
  },
  keep_price: {
    name: "Mantener el precio de venta",
    description: "Con una entrega nueva, un producto a la venta empieza con el precio que ya tiene.",
    group: "compras",
    defaultOn: true,
    perShop: false,
  },
  direct_price: {
    name: "Cambiar un precio",
    description: "Cambia el precio de un producto sin que llegue mercancía.",
    group: "compras",
    defaultOn: true,
    perShop: false,
    affectsTills: true,
  },
  buy_order: {
    name: "Tu pedido",
    description: "Guarda las cajas que decides comprar de cada producto.",
    group: "compras",
    defaultOn: true,
    perShop: false,
    requires: ["tomorrow_buying"],
  },
  buy_budget: {
    name: "Presupuesto del pedido",
    description: "Suma el pedido en euros y lo compara con tu presupuesto.",
    group: "compras",
    defaultOn: true,
    perShop: false,
    requires: ["tomorrow_buying"],
  },

  // ---- Cierre e informes ---------------------------------------------------
  day_close: {
    name: "Cierre del día",
    description: "La pantalla «Cierre»: si el stock y las ventas del día cuadran.",
    group: "informes",
    defaultOn: true,
    perShop: false,
  },
  nightly_report: {
    name: "Informe de cierre",
    description: "Envía ventas, margen y merma al cerrar la última tienda, como tarde a las 22:30.",
    group: "informes",
    defaultOn: true,
    perShop: false,
    requires: ["owner_messages"],
  },
  price_mismatch: {
    name: "Aviso de precios distintos",
    description: "Señala en «Resumen» y en el informe lo cobrado a un precio distinto del de la lista.",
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
    locked: "Sin él no habría forma de volver a encender nada.",
  },

  // ---- Avisos --------------------------------------------------------------
  owner_messages: {
    name: "Avisos por Telegram o WhatsApp",
    description: "Manda al encargado los traspasos, el informe y el consejo, y acepta sus respuestas.",
    group: "avisos",
    defaultOn: true,
    perShop: false,
    neededAs: { name: "los avisos por mensaje", off: "apagados" },
  },

  // ---- IA ------------------------------------------------------------------
  invoice_scan: {
    name: "Escanear facturas",
    description: "Lee las fotos de las facturas y prepara los productos.",
    group: "ia",
    defaultOn: true,
    perShop: false,
  },
  crate_scan: {
    name: "Escanear cajas (descarga)",
    description: "Cuenta las cajas de una foto y las apunta en la tienda donde se bajan.",
    group: "ia",
    defaultOn: true,
    perShop: false,
    offWarning: "Sin repartir las cajas, al publicar los precios no entra stock en ninguna tienda.",
  },
} as const satisfies Record<string, FeatureSpec>;

export type FeatureKey = keyof typeof definitions;

export const FEATURES: Readonly<Record<FeatureKey, FeatureSpec<FeatureKey>>> = definitions;

/** Every feature that is built, in registry order: the order of the menu. */
export const FEATURE_KEYS = (Object.keys(definitions) as FeatureKey[]).filter((key) => FEATURES[key].pending !== true);

export function isFeatureKey(key: unknown): key is FeatureKey {
  return typeof key === "string" && Object.hasOwn(definitions, key);
}

/** The switch of each payment method: a new method does not compile until it has one. */
export const PAYMENT_FEATURE: Readonly<Record<PaymentMethod, FeatureKey>> = {
  cash: "payment_cash",
  card: "payment_card",
  bizum: "payment_bizum",
};
