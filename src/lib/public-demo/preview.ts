import type { Metadata } from "next";

/**
 * What a chat or a social network shows for a link to the public demo, in English and Spanish. The
 * picture is made by design/demo-artwork/link-preview.mjs. No address of the site is written here:
 * Next adds the one it runs on (on Vercel, the project's own domain). Search engines are still
 * told to stay out (src/app/layout.tsx); link previews do not mind.
 */
const TITLE = "Huerta: till, stock and buying for fruit shops · caja, stock y compra";
const DESCRIPTION =
  "Interactive demo with invented data: sell, close the day, see what to buy tomorrow. Demo con datos inventados: vende, cierra el día y mira qué comprar mañana.";
const PICTURE = {
  url: "/demo/link-preview.jpg",
  width: 1200,
  height: 630,
  alt: "Huerta: an orange, black grapes and borage, one for each of three fruit shops · una naranja, uva negra y borraja, una por cada frutería",
};

export const LINK_PREVIEW: Metadata = {
  description: "Caja, stock y compra de tres fruterías en Zaragoza: una demo con datos inventados. Till, stock and buying for three fruit shops: a demo with invented data.",
  openGraph: { type: "website", siteName: "Huerta", locale: "en_GB", alternateLocale: "es_ES", title: TITLE, description: DESCRIPTION, images: [PICTURE] },
  twitter: { card: "summary_large_image", title: TITLE, description: DESCRIPTION, images: [PICTURE] },
};
