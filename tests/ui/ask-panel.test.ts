import { createElement, type EffectCallback } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AskPanel, type AskPanelProps } from "@/components/pos/closing/AskPanel";
import { Button } from "@/components/ui/Button";
import type { Sum } from "@/lib/admin/sum";
import { elements } from "../support/elements";

interface Hooks {
  ref: (first: unknown) => { current: unknown };
  effect: (run: EffectCallback, on: readonly unknown[]) => void;
}

/** While this is set, AskPanel's hooks are kept by `stage` below; otherwise they are React's. */
const byHand = vi.hoisted(() => ({ hooks: null as Hooks | null }));

vi.mock("react", async (original) => {
  const react = await original<typeof import("react")>();
  return {
    ...react,
    useId: () => (byHand.hooks ? "id" : react.useId()),
    useRef: (first: unknown) => (byHand.hooks ? byHand.hooks.ref(first) : react.useRef(first)),
    useEffect: (run: EffectCallback, on: readonly unknown[]) => (byHand.hooks ? byHand.hooks.effect(run, on) : react.useEffect(run, on)),
  };
});

const SUM: Sum = {
  terms: [
    { label: "Balanza 1", sign: "", value: "1.204,80" },
    { label: "Sábado 26", sign: "−", value: "612,40" },
  ],
  result: { label: "Hoy", value: "592,40", unit: "€" },
};

function asking(more: Partial<AskPanelProps> = {}): { props: AskPanelProps; said: string[] } {
  const said: string[] = [];
  const answer = (label: string) => ({ label, onPress: () => void said.push(label) });
  return { said, props: { question: "¿Este total lleva también lo del sábado 26?", answers: [answer("Sí: hoy son 592,40 €"), answer("No: hoy son 1.204,80 €")], quiet: answer("Otros días"), ...more } };
}

afterEach(() => {
  byHand.hooks = null;
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("what AskPanel shows", () => {
  const html = (more?: Partial<AskPanelProps>) => renderToStaticMarkup(createElement(AskPanel, asking(more).props));
  const text = (markup: string) => markup.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
  /** The text of the elements an aria attribute of the panel names, in its order. */
  const named = (markup: string, attribute: string) => {
    const ids = new RegExp(`^<div role="group"[^>]* ${attribute}="([^"]+)"`).exec(markup)?.[1].split(" ") ?? [];
    return ids.map((id) => text(new RegExp(`<(p|dl) id="${id}"[^>]*>(.*?)</\\1>`).exec(markup)?.[2] ?? "MISSING"));
  };

  it("names the group by its question and reads the rest after it", () => {
    const markup = html({ text: "Aquí ya está apuntado: 592,40 €.", sum: SUM, note: "Si no lo sabes no pasa nada." });
    expect(named(markup, "aria-labelledby")).toEqual(["¿Este total lleva también lo del sábado 26?"]);
    expect(named(markup, "aria-describedby")).toEqual([
      "Aquí ya está apuntado: 592,40 €.",
      "Balanza 1 1.204,80 Sábado 26 − menos 612,40 Hoy = igual a 592,40 €",
      "Si no lo sabes no pasa nada.",
    ]);
  });

  it("describes nothing when there is only a question", () => {
    expect(html()).not.toContain("aria-describedby");
  });

  it("gives both answers the same white key, and no key is green", () => {
    const keys = [...html().matchAll(/<button type="button" class="([^"]+)">([^<]+)/g)].map(([, look, label]) => ({ look, label }));
    expect(keys.map((key) => key.label)).toEqual(["Sí: hoy son 592,40 €", "No: hoy son 1.204,80 €", "Otros días"]);
    expect(keys[0].look).toBe(keys[1].look);
    expect(keys[0].look).toContain("bg-surface");
    expect(keys[2].look).toContain("bg-transparent");
    for (const { look } of keys) {
      expect(look).toContain("min-h-16");
      expect(look).not.toMatch(/bg-(primary|alert)/);
    }
  });

  it("leaves out what the question does not have", () => {
    const markup = html({ quiet: undefined });
    expect(markup.match(/<button/g)).toHaveLength(2);
    expect(markup).not.toContain("<dl");
  });

  it("has its English line only in the public demo", () => {
    const english = "Does this total still hold Saturday's sales?";
    vi.stubEnv("PUBLIC_DEMO", "");
    expect(html({ english })).not.toContain('lang="en"');
    vi.stubEnv("PUBLIC_DEMO", "1");
    const markup = html({ english });
    expect(markup).toContain('<p lang="en"');
    expect(named(markup, "aria-labelledby")).toEqual(["¿Este total lleva también lo del sábado 26?"]);
  });

  it("can take the focus unless it stands in a list", () => {
    expect(html()).toMatch(/^<div role="group"[^>]* tabindex="-1"/);
    expect(html({ takesFocus: false })).not.toContain("tabindex");
  });
});

/** As much of an element as AskPanel touches. */
interface Fake {
  name: string;
  parentElement: Fake | null;
  isConnected: boolean;
  disabled?: boolean;
  keys: Fake[];
  focus: () => void;
  scrollIntoView: () => void;
  contains: (other: unknown) => boolean;
  matches: () => boolean;
  querySelector: () => Fake | null;
}

/** The till around the question: a column with the pad's keys, in it a wrapper, in that the question. */
function stage(first: AskPanelProps) {
  const page = { activeElement: null as Fake | null, body: null as Fake | null };
  const element = (name: string, parentElement: Fake | null = null): Fake => {
    const self: Fake = {
      name,
      parentElement,
      isConnected: true,
      keys: [],
      focus: () => {
        if (self.isConnected && !self.disabled) page.activeElement = self;
      },
      scrollIntoView: () => {},
      contains: (other) => other === self,
      matches: () => self.disabled === true,
      querySelector: () => self.keys[0] ?? null,
    };
    return self;
  };
  const body = (page.body = element("body"));
  const column = element("column", body);
  const wrapper = element("wrapper", column);
  const box = element("question", wrapper);
  const green = element("Apuntar 592,40 €", column);
  page.activeElement = green;
  vi.stubGlobal("document", page);
  const now = vi.spyOn(performance, "now").mockReturnValue(0);

  const refs: { current: unknown }[] = [];
  const effects: { on: readonly unknown[]; run: EffectCallback; undo: ReturnType<EffectCallback> }[] = [];
  let tree: unknown;
  const render = (props: AskPanelProps, at: number) => {
    now.mockReturnValue(at);
    const due: (() => void)[] = [];
    let r = 0;
    let e = 0;
    byHand.hooks = {
      ref: (value) => (refs[r++] ??= { current: value }),
      effect: (run, on) => {
        const i = e++;
        const before = effects[i];
        if (before && before.on.every((value, k) => Object.is(value, on[k]))) return;
        due.push(() => {
          before?.undo?.();
          effects[i] = { on, run, undo: run() };
        });
      },
    };
    tree = AskPanel(props);
    byHand.hooks = null;
    refs[0].current = box;
    for (const run of due) run();
  };
  /** What React does in development right after the first drawing: every effect undone and run again. */
  const strict = () => {
    for (const effect of effects) effect.undo?.();
    for (const effect of effects) effect.undo = effect.run();
  };
  /** The question goes, and with it the wrapper and whatever in it had the focus. */
  const remove = () => {
    for (const gone of [wrapper, box]) gone.isConnected = false;
    wrapper.parentElement = null;
    if (page.activeElement === box) page.activeElement = body;
    for (const effect of effects) effect.undo?.();
  };
  const tap = (label: string, at: number) => {
    const key = elements(tree).find((node) => node.type === Button && node.props.children === label);
    (key?.props.onClick as (event: { timeStamp: number }) => void)({ timeStamp: at });
  };
  render(first, 1_000);
  return { page, element, column, green, render, strict, remove, tap };
}

describe("when AskPanel hears a tap", () => {
  const YES = "Sí: hoy son 592,40 €";

  it("is deaf for 400 ms: the second tap of a double tap answers nothing", () => {
    const { props, said } = asking();
    const { tap } = stage(props);
    for (const at of [1_000, 1_120, 1_399]) for (const label of [YES, "No: hoy son 1.204,80 €", "Otros días"]) tap(label, at);
    expect(said).toEqual([]);
    tap(YES, 1_400);
    expect(said).toEqual([YES]);
  });

  it("goes by when the finger came, not by when a busy tablet got round to it", () => {
    const { props, said } = asking();
    const { tap } = stage(props);
    vi.spyOn(performance, "now").mockReturnValue(5_000);
    tap(YES, 880); // before the question was there
    tap(YES, 1_150);
    expect(said).toEqual([]);
  });

  it("answers once, however long the question stays", () => {
    const { props, said } = asking();
    const { tap } = stage(props);
    tap(YES, 2_000);
    tap(YES, 2_150);
    tap("Otros días", 2_399);
    expect(said).toEqual([YES]);
  });

  it("is deaf again for the next question in the same place", () => {
    const { props, said } = asking();
    const { tap, render } = stage(props);
    tap(YES, 2_000);
    const next = asking({ question: "¿Está ya borrado el total en la balanza?" });
    render(next.props, 2_300);
    tap(YES, 2_699);
    expect([...said, ...next.said]).toEqual([YES]);
    tap(YES, 2_700);
    expect(next.said).toEqual([YES]);
  });

  it("stays awake while the same question is only drawn again", () => {
    const { props, said } = asking();
    const { tap, render, page, green } = stage(props);
    green.focus(); // the person went elsewhere meanwhile
    render({ ...props }, 30_000);
    expect(page.activeElement?.name).toBe("Apuntar 592,40 €");
    tap(YES, 30_010);
    expect(said).toEqual([YES]);
  });
});

describe("where AskPanel puts the focus", () => {
  it("on the question, never on an answer", () => {
    expect(stage(asking().props).page.activeElement?.name).toBe("question");
  });

  it("back on the key it came from", () => {
    const { page, remove } = stage(asking().props);
    remove();
    expect(page.activeElement?.name).toBe("Apuntar 592,40 €");
  });

  it("on the first key in its place when that one is gone, though the wrapper went too", () => {
    const { page, element, column, green, remove } = stage(asking().props);
    green.isConnected = false;
    column.keys = [element("1", column)];
    remove();
    expect(page.activeElement?.name).toBe("1");
  });

  it("not on a key that cannot be used now", () => {
    const { page, element, column, green, remove } = stage(asking().props);
    green.disabled = true;
    column.keys = [element("1", column)];
    remove();
    expect(page.activeElement?.name).toBe("1");
  });

  it("nowhere, when a closed dialog or the next screen has placed it already", () => {
    const { page, element, remove } = stage(asking().props);
    element("Cambiar algo").focus();
    remove();
    expect(page.activeElement?.name).toBe("Cambiar algo");
  });

  it("remembers the first key through several questions", () => {
    const { page, render, remove } = stage(asking().props);
    render(asking({ question: "¿Está ya borrado el total en la balanza?" }).props, 3_000);
    expect(page.activeElement?.name).toBe("question");
    remove();
    expect(page.activeElement?.name).toBe("Apuntar 592,40 €");
  });

  it("does not take itself for that key when React runs its effects twice", () => {
    const { page, strict, remove } = stage(asking().props);
    strict();
    expect(page.activeElement?.name).toBe("question");
    remove();
    expect(page.activeElement?.name).toBe("Apuntar 592,40 €");
  });

  it("nowhere at all in a list, where it is just as deaf", () => {
    const { props, said } = asking({ takesFocus: false });
    const { page, tap, remove } = stage(props);
    expect(page.activeElement?.name).toBe("Apuntar 592,40 €");
    tap("Otros días", 1_399);
    expect(said).toEqual([]);
    tap("Otros días", 1_400);
    expect(said).toEqual(["Otros días"]);
    remove();
    expect(page.activeElement?.name).toBe("Apuntar 592,40 €");
  });
});
