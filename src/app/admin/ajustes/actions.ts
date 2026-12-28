"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { action } from "@/lib/actions";
import { getTrustedDevice } from "@/lib/auth/session";
import { ShopIdSchema, type ActionResult } from "@/lib/contracts";
import { parseInput } from "@/lib/errors";
import { deviceRef } from "@/lib/features/menu";
import { isFeatureKey, type FeatureKey } from "@/lib/features/registry";
import type { FeatureChange } from "@/lib/features/resolve";
import { changeFeatures, restoreDefaultFeatures, type FeatureActor } from "@/lib/features/server";

/**
 * The owner's writes of "Funciones". Both name the revision the owner was looking at: a
 * change made meanwhile on another device answers SETTINGS_CONFLICT and nothing is written.
 */

const ChangeInputSchema = z.object({
  expected_revision: z.number().int().nonnegative(),
  changes: z
    .array(
      z.object({
        key: z.custom<FeatureKey>(isFeatureKey, "Función desconocida."),
        shop_id: ShopIdSchema.nullable(),
        enabled: z.boolean().nullable(),
      }),
    )
    .min(1)
    .max(100),
});

const RestoreInputSchema = z.object({ expected_revision: z.number().int().nonnegative() });

async function currentActor(): Promise<FeatureActor> {
  const device = await getTrustedDevice();
  return { by: "owner", from: device ? deviceRef(device.deviceId) : null };
}

/** Every screen shows or hides something: the whole tree is re-rendered. */
function revalidateEverything(): void {
  revalidatePath("/", "layout");
}

export async function changeFeatureSwitches(input: { expected_revision: number; changes: FeatureChange[] }): Promise<ActionResult<null>> {
  return action("admin/changeFeatures", "owner", async () => {
    const v = parseInput(ChangeInputSchema, input, "Cambio no válido.");
    await changeFeatures(v.changes, v.expected_revision, await currentActor());
    revalidateEverything();
    return null;
  });
}

export async function restoreFeatureDefaults(input: { expected_revision: number }): Promise<ActionResult<null>> {
  return action("admin/restoreFeatureDefaults", "owner", async () => {
    const v = parseInput(RestoreInputSchema, input, "Cambio no válido.");
    await restoreDefaultFeatures(v.expected_revision, await currentActor());
    revalidateEverything();
    return null;
  });
}
