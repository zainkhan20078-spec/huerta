import "server-only";
import { cookies } from "next/headers";
import { z } from "zod";
import { isProduction } from "../env";
import { AppError } from "../errors";
import { applyChanges, defaultOf, demoDefaults, type FeatureOverride } from "../features/resolve";
import type { FeatureLogEntry, SettingsStore } from "../features/server";

/**
 * "Funciones" in the public demo: what a visitor switches stays in their own browser. Nobody
 * changes the demo for anybody else and nothing reaches the database, where a switch somebody
 * moved counts as real data (supabase/demo/setup.sql). The cookie is not signed: whoever edits
 * it changes only what they see themselves.
 */

export const VISITOR_SWITCHES_COOKIE = "demo_switches";
const ONE_DAY_SECONDS = 24 * 60 * 60;
/** Changes kept for "Cambios recientes", so that every switch and its history fit in one cookie (4 KB). */
const HISTORY_ENTRIES = 10;

const Key = z.string().max(64);
const Shop = z.number().int().nullable();

const StateSchema = z.object({
  /** Changes so far: the menu's revision. */
  revision: z.number().int().nonnegative(),
  from: z.string().max(64).nullable(),
  /** [feature, shop or null, on] */
  on: z.array(z.tuple([Key, Shop, z.boolean()])).max(100),
  /** Newest first: [id, feature, shop or null, before, after, epoch seconds] */
  log: z.array(z.tuple([z.number().int(), Key, Shop, z.boolean().nullable(), z.boolean().nullable(), z.number().int()])).max(HISTORY_ENTRIES),
});
type State = z.infer<typeof StateSchema>;

const NOTHING: State = { revision: 0, from: null, on: [], log: [] };

function decode(raw: string | undefined): State {
  if (raw === undefined) return NOTHING;
  try {
    return StateSchema.parse(JSON.parse(Buffer.from(raw, "base64url").toString("utf8")));
  } catch {
    return NOTHING; // edited or from an older version: the demo as it comes
  }
}

const readState = async (): Promise<State> => decode((await cookies()).get(VISITOR_SWITCHES_COOKIE)?.value);

/** A till that is off is the demo's own default (one shop) or was never this visitor's to switch off. */
const choicesIn = (state: State): FeatureOverride[] =>
  state.on.filter(([key, , enabled]) => key !== "till" || enabled).map(([key, shop_id, enabled]) => ({ key, shop_id, enabled }));

export function visitorSettingsStore(): SettingsStore {
  return {
    defaults: demoDefaults,

    async forViewer(shared) {
      return [...shared, ...choicesIn(await readState())];
    },

    async readMenu(historyLimit) {
      const state = await readState();
      const changes = state.log.slice(0, historyLimit).map(
        ([id, key, shop_id, old_enabled, new_enabled, at]): FeatureLogEntry => ({
          id,
          key,
          shop_id,
          old_enabled,
          new_enabled,
          changed_by: "owner",
          changed_from: state.from,
          changed_at: new Date(at * 1000).toISOString(),
        }),
      );
      return { revision: state.revision, overrides: choicesIn(state), changes };
    },

    // The caller has compared the revision, read from this same request's cookie.
    async write(changes, _expectedRevision, actor) {
      if (changes.some((c) => c.key === "till" && c.enabled === false && defaultOf(demoDefaults(), "till", c.shop_id))) {
        throw new AppError(422, "DEMO_LIMIT", "Demo pública: esta caja no se puede apagar en la demo. Las demás funciones sí, y el cambio solo lo ves tú.");
      }
      const state = await readState();
      const before = choicesIn(state);
      const now = Math.floor(Date.now() / 1000);
      let revision = state.revision;
      const log: State["log"] = [...state.log];
      for (const c of changes) {
        const old = before.find((o) => o.key === c.key && o.shop_id === c.shop_id)?.enabled ?? null;
        if (old !== c.enabled) log.unshift([++revision, c.key, c.shop_id, old, c.enabled, now]);
      }
      const next: State = {
        revision,
        from: actor.from,
        on: applyChanges(before, changes).map((o) => [o.key, o.shop_id, o.enabled]),
        log: log.slice(0, HISTORY_ENTRIES),
      };
      (await cookies()).set(VISITOR_SWITCHES_COOKIE, Buffer.from(JSON.stringify(next)).toString("base64url"), {
        httpOnly: true,
        secure: isProduction(),
        sameSite: "lax",
        path: "/",
        maxAge: ONE_DAY_SECONDS,
      });
    },
  };
}
