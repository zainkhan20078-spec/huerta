import { redirect } from "next/navigation";

/** /pos without a shop: back to the launcher to pick a till. */
export default function PosIndexPage(): never {
  redirect("/");
}
