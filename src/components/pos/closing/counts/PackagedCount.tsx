"use client";

import { ArrowLeft } from "lucide-react";
import { useEffect, useEffectEvent, useMemo, useRef, useState } from "react";
import { InEnglish } from "@/components/demo/InEnglish";
import { NumberPad } from "@/components/pos/pad/NumberPad";
import { useTill } from "@/components/pos/till-context";
import { Button } from "@/components/ui/Button";
import { Notice } from "@/components/ui/Notice";
import { useDraft } from "@/hooks/useDraft";
import { useTransient } from "@/hooks/useTransient";
import { productsWord } from "@/lib/closing/count-draft";
import { cn } from "@/lib/cn";
import { closingDayAt } from "@/lib/closing/closing-day";
import { countQuestion } from "@/lib/closing/questions";
import { COUNTED_STEP, UnitCountDraftSchema, unitCountItems, unitQuestionText, unitTotal, type UnitCountDraft, type UnitCountRow as Typed } from "@/lib/closing/unit-count";
import { useFeature } from "@/lib/features/client";
import { formatInt } from "@/lib/money";
import { formatTimeMadrid } from "@/lib/time";
import { draftKey, getBrowserDrafts } from "@/lib/offline/drafts";
import { OutboxError } from "@/lib/offline/outbox";
import { randomUuid } from "@/lib/pos/device";
import { padShown } from "@/lib/pos/pad";
import { soldByUnit } from "@/lib/pos/unit-stock";
import { AskPanel } from "../AskPanel";
import { ActColumn, StepFrame } from "../frame";
import { UNIT_FIELD_WORDS, UnitCountRow, type UnitField } from "./UnitCountRow";

const STEP = "packaged-count";
/** A figure left on the tablet longer than this says nothing any more. */
const KEPT_MS = 24 * 60 * 60_000;
const MOST_UNITS = 100_000;

interface Active {
  id: string;
  field: UnitField;
}

/**
 * "Contar envasados": every packaged product by name, cases and loose units with the pad beside them. It works at any time of
 * the day. Every key is a draft on the tablet; "Listo", or leaving, queues one entry with everything counted.
 * `onBack`: the screen has its own header (from "Otras tiendas"); inside "Cerrar tienda" the header above it is the shell's.
 */
export function PackagedCount({ onDone, say, onBack }: { onDone: () => void; say?: (line: string) => void; onBack?: () => void }) {
  const { shop, products, outbox, closing, rowOf, sales, clock } = useTill();
  const tillOn = useFeature("till", shop.id);
  const items = useMemo(() => products.filter(soldByUnit), [products]);
  const [draft, saveDraft] = useDraft(shop.id, null, STEP, UnitCountDraftSchema);
  const today = closingDayAt(clock.now());
  const [sentToday] = useDraft(shop.id, today, COUNTED_STEP, UnitCountDraftSchema);
  const typed: UnitCountDraft = draft ?? {};
  /** What is shown: what is being typed, over what was counted today. */
  const rows: UnitCountDraft = { ...(sentToday ?? {}), ...typed };
  const perCaseOf = (id: string) => items.find((p) => p.id === id)?.units_per_case ?? 1;
  const firstField = (id: string): UnitField => (perCaseOf(id) > 1 ? "cases" : "loose");
  const [active, setActive] = useState<Active | null>(() => (items[0] ? { id: items[0].id, field: (items[0].units_per_case ?? 1) > 1 ? "cases" : "loose" } : null));
  const [question, setQuestion] = useState<string | null>(null);
  const [asked, setAsked] = useState<readonly string[]>([]);
  const [failed, setFailed] = useState<string | null>(null);
  const [reason, refuse] = useTransient<string>(3_000);

  const key = draftKey(shop.id, null, STEP);
  /** As it is now, not as it was drawn. */
  const latest = (): UnitCountDraft => {
    const parsed = UnitCountDraftSchema.safeParse(getBrowserDrafts().get(key));
    return parsed.success ? parsed.data : {};
  };
  const write = (next: UnitCountDraft) => saveDraft(next);
  const set = (id: string, change: Partial<Typed>) => {
    const now = latest();
    // A row counted before is counted again: the figure not typed stays as it was.
    const counted = sentToday?.[id];
    const before = now[id] ?? { id: randomUuid(), cases: counted?.cases ?? "", loose: counted?.loose ?? "", at: "", kept: ["cases" as const, "loose" as const] };
    const kept = before.kept?.filter((field) => change[field] === undefined);
    write({ ...now, [id]: { ...before, ...change, kept, at: new Date().toISOString(), confirmed: false } });
  };

  // Figures of another day are dropped when the screen opens: they say nothing about the shelf now.
  useEffect(() => {
    const parsed = UnitCountDraftSchema.safeParse(getBrowserDrafts().get(key));
    if (!parsed.success) return;
    const fresh = Object.entries(parsed.data).filter(([, row]) => Date.now() - Date.parse(row.at) < KEPT_MS);
    if (fresh.length < Object.keys(parsed.data).length) getBrowserDrafts().set(key, Object.fromEntries(fresh));
  }, [key]);

  /** Everything typed goes, as one entry. A count never waits for an answer. */
  const send = async (): Promise<number> => {
    const going = latest();
    const counted = unitCountItems(going, items);
    if (counted.length === 0) return 0;
    await outbox.submit({ kind: "counts", payload: { context: "anytime", items: counted }, label: { title: "Contar envasados", detail: productsWord(counted.length) } });
    const sent = new Set(counted.map((c) => c.id));
    const doneKey = draftKey(shop.id, closingDayAt(clock.now()), COUNTED_STEP);
    const done = UnitCountDraftSchema.safeParse(getBrowserDrafts().get(doneKey));
    getBrowserDrafts().set(doneKey, { ...(done.success ? done.data : {}), ...Object.fromEntries(Object.entries(going).filter(([, row]) => sent.has(row.id))) });
    const rest = Object.fromEntries(Object.entries(latest()).filter(([, row]) => !sent.has(row.id)));
    if (Object.keys(rest).length === 0) getBrowserDrafts().clear(key);
    else getBrowserDrafts().set(key, rest);
    return counted.length;
  };

  // Leaving by any way queues what was typed. Waited for a moment: a screen that is only drawn again has not been left.
  const leaving = useRef<ReturnType<typeof setTimeout> | null>(null);
  const left = useEffectEvent(() => void send().catch(() => undefined));
  useEffect(() => {
    if (leaving.current !== null) clearTimeout(leaving.current);
    return () => {
      leaving.current = setTimeout(left, 0);
    };
  }, []);

  /** Whether this row's figure is odd and nobody has been asked about it. */
  const odd = (id: string): boolean => {
    const row = latest()[id];
    const units = row ? unitTotal(row, perCaseOf(id)) : null;
    if (units === null || asked.includes(id)) return false;
    const waiting = closing?.waiting.find((w) => w.product_id === id)?.quantity ?? 0;
    return countQuestion(units, { row: rowOf(id), caseSize: perCaseOf(id), waiting, countedBefore: closing?.counted_before.includes(id) ?? false, tillOn }) !== null;
  };

  /** To another figure; leaving a row asks about it, once. */
  const go = (next: Active) => {
    if (active && active.id !== next.id && odd(active.id)) {
      setAsked([...asked, active.id]);
      setQuestion(active.id);
      return;
    }
    setActive(next);
  };
  const after = (id: string): Active => {
    const at = items.findIndex((p) => p.id === id);
    const next = items[Math.min(at + 1, items.length - 1)];
    return { id: next.id, field: firstField(next.id) };
  };
  const nextRow = (id: string) => {
    if (odd(id)) {
      setAsked([...asked, id]);
      setQuestion(id);
    } else setActive(after(id));
  };
  const next = () => {
    if (!active) return;
    if (active.field === "cases") setActive({ id: active.id, field: "loose" });
    else nextRow(active.id);
  };
  const none = () => {
    if (!active) return;
    set(active.id, { cases: firstField(active.id) === "cases" ? "0" : "", loose: "0" });
    nextRow(active.id);
  };

  const listo = async () => {
    let n: number;
    try {
      n = await send();
    } catch (err) {
      setFailed(err instanceof OutboxError ? err.message : new OutboxError("STORAGE").message);
      return;
    }
    if (n > 0) {
      const said = `${formatInt(n)} ${n === 1 ? "envasado contado" : "envasados contados"}.`;
      say?.(sales.online && !sales.offline && !outbox.status.offline ? said : `${said} Se envían cuando vuelva la conexión.`);
    }
    onDone();
  };

  const counted = items.filter((p) => rows[p.id] && unitTotal(rows[p.id], p.units_per_case ?? 1) !== null).length;
  const product = active ? items.find((p) => p.id === active.id) : undefined;
  const shown = active ? (rows[active.id]?.[active.field] ?? "") : "";
  // The pad types afresh over a figure that only stands there from before.
  const value = active && typed[active.id] && !typed[active.id].kept?.includes(active.field) ? (typed[active.id][active.field] ?? "") : "";
  const asking = question === null ? undefined : items.find((p) => p.id === question);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {/* Opened as a step, this row holds only the count: on a low tablet its height is the keypad's. */}
      <div className={cn("flex min-h-16 flex-wrap items-center gap-x-4 gap-y-1 border-b border-line bg-surface px-3 py-1", !onBack && "snug:min-h-0")}>
        {onBack && (
          <Button icon={<ArrowLeft className="size-6" aria-hidden />} onClick={onBack}>
            Volver
          </Button>
        )}
        {onBack && <h2 className="text-xl font-bold">Contar envasados</h2>}
        <p role="status" className="num ml-auto text-lg font-semibold">
          {items.length > 0 && `${formatInt(counted)} de ${formatInt(items.length)}`}
        </p>
      </div>
      <StepFrame
        act={
          <ActColumn
            screen={asking ? "question" : "pad"}
            figure={product && !asking ? { label: UNIT_FIELD_WORDS[active!.field], hint: product.name, value: shown === "" ? "–" : padShown(shown) } : undefined}
            action={asking ? undefined : { label: "Listo", onPress: () => void listo() }}
          >
            {asking ? (
              <AskPanel
                question="¿Seguro?"
                text={`${unitQuestionText(asking.name, unitTotal(rows[asking.id] ?? { cases: "", loose: "" }, asking.units_per_case ?? 1) ?? 0)} Cuéntalo otra vez, en la tienda y en el almacén.`}
                answers={[
                  {
                    label: "Cambiar",
                    onPress: () => {
                      setActive({ id: asking.id, field: firstField(asking.id) });
                      set(asking.id, { cases: "", loose: "" });
                      setQuestion(null);
                    },
                  },
                  {
                    label: "Sí, es así",
                    onPress: () => {
                      const now = latest();
                      write({ ...now, [asking.id]: { ...now[asking.id], confirmed: true } });
                      setActive(after(asking.id));
                      setQuestion(null);
                    },
                  },
                ]}
                english="Are you sure? Count it again, in the shop and in the store room."
              />
            ) : (
              product && (
                <NumberPad
                  key={`${active!.id}:${active!.field}`}
                  kind="units"
                  value={value}
                  onChange={(text) => set(active!.id, { [active!.field]: text })}
                  max={active!.field === "cases" ? Math.floor(MOST_UNITS / (product.units_per_case ?? 1)) : MOST_UNITS}
                  corner={{ label: "Nada", onPress: none }}
                  next={next}
                  onRefused={refuse}
                />
              )
            )}
            {reason && <p className="mt-2 font-semibold text-alert-ink">{reason}</p>}
          </ActColumn>
        }
        wide
      >
        {failed && <Notice tone="error">{failed}</Notice>}
        <div>
          <p className="text-lg">Cuenta todo: en la tienda y en el almacén.</p>
          <InEnglish className="max-lg:hidden">Count what is left, in cases and loose units.</InEnglish>
        </div>
        {items.length === 0 ? (
          <p className="text-lg text-ink-muted">Todavía no hay envasados.</p>
        ) : (
          <ul className="divide-y divide-line rounded-card border border-line bg-surface">
            {items.map((p) => (
              <UnitCountRow
                key={p.id}
                product={p}
                note={!typed[p.id] && sentToday?.[p.id] ? `Contado a las ${formatTimeMadrid(sentToday[p.id].at)}. Caja de ${formatInt(p.units_per_case ?? 1)}` : undefined}
                cases={rows[p.id]?.cases ?? ""}
                loose={rows[p.id]?.loose ?? ""}
                total={rows[p.id] ? unitTotal(rows[p.id], p.units_per_case ?? 1) : null}
                active={active?.id === p.id && !asking ? active.field : null}
                onPick={(field) => go({ id: p.id, field })}
              />
            ))}
          </ul>
        )}
      </StepFrame>
    </div>
  );
}
