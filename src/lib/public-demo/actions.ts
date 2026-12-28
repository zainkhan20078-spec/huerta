"use server";

import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { VISITOR_COOKIES } from "./visitor";

/** "Empezar de nuevo" (DemoBanner): the visitor's own changes are forgotten. */
export async function restartDemo(): Promise<void> {
  const jar = await cookies();
  for (const name of VISITOR_COOKIES) jar.delete(name);
  redirect("/");
}
