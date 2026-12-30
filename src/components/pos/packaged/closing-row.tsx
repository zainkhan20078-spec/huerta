import { PackagedCount } from "../closing/counts/PackagedCount";
import type { ClosingRow, PartProps } from "../closing/closing-step";

function PackagedScreen({ onDone, say }: PartProps) {
  return <PackagedCount onDone={onDone} say={say} />;
}

/** "Contar envasados": a row of the closing that is no step. A count at any time, never missing. */
export const packagedRow: ClosingRow | null = {
  id: "packaged",
  feature: "packaged_goods",
  title: "Contar envasados",
  what: "Bebidas, conservas y tarros",
  figure: () => "",
  Screen: PackagedScreen,
};
