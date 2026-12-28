// The ink drawer. Every picture is mixed from these and nothing else, which is
// what makes 23 separate drawings read as one printed set.
/**
 * Yellow and amber are kept for the OFERTA price card, so no picture may stand on
 * them or anything near: hue between tan and yellow-green, not dark, not grey.
 */
export function readsAsYellow(hex) {
  const [r, g, b] = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255);
  const [max, min] = [Math.max(r, g, b), Math.min(r, g, b)];
  const light = (max + min) / 2;
  const sat = max === min ? 0 : (max - min) / (1 - Math.abs(max + min - 1));
  const hue = max === min ? 0 : (60 * (max === r ? (g - b) / (max - min) + 6 : max === g ? (b - r) / (max - min) + 2 : (r - g) / (max - min) + 4)) % 360;
  return hue >= 28 && hue <= 75 && light >= 0.38 && sat >= 0.35;
}

export const INK = {
  paper: "#FBF4E4",
  cream: "#F4E3B5",
  key: "#251B30",

  rojo: "#D8362A",
  granate: "#8C1C33",
  carmin: "#B5232F",
  vino: "#6B2440",
  coral: "#E86F52",
  rosa: "#F0A294",

  naranja: "#F28A14",
  teja: "#D4560F",
  ladrillo: "#B2442C",
  siena: "#8E4A28",
  nogal: "#5E3220",
  cuero: "#B4743A",
  canela: "#C98F4E",
  arcilla: "#DDB265",

  oro: "#F2B52C",
  paja: "#F7D56E",
  limon: "#F8D21C",
  ocre: "#C9921F",
  oliva: "#9C9A2A",
  aceite: "#747622",
  pera: "#C6B53C",
  lima: "#B9CB3F",
  brote: "#DCE7A2",

  hoja: "#3C8A45",
  verde: "#24704A",
  bosque: "#1C5139",
  umbria: "#123A30",
  salvia: "#B8D3B0",
  olivo: "#5F7F5A",

  turquesa: "#2A8E92",
  petroleo: "#155A66",
  cielo: "#A8CDE6",
  cobalto: "#2457A8",
  indigo: "#2D3170",
  ciruela: "#56264F",
  violeta: "#6A4A8C",
  lila: "#BBA6D6",
  lavanda: "#DCD2EC",
};
