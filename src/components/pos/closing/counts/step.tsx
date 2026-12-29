"use client";

import { useEffect, useEffectEvent, useState } from "react";
import { z } from "zod";
import { InEnglish } from "@/components/demo/InEnglish";
import { ProductTile } from "@/components/product/ProductTile";
import { Modal } from "@/components/ui/Modal";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { useDraft } from "@/hooks/useDraft";
import { closingDayAt } from "@/lib/closing/closing-day";
import {
  answered,
  answerWords,
  CountDraftSchema,
  countedText,
  countedToast,
  countList,
  countPayload,
  countRows,
  emptyCountDraft,
  gramsOfQuarters,
  isOdd,
  productsWord,
  unanswered,
  withoutSent,
  type CountAnswer,
  type CountDraft,
  type CountRow as Row,
} from "@/lib/closing/count-draft";
import { useFeature } from "@/lib/features/client";
import { draftKey, getBrowserDrafts } from "@/lib/offline/drafts";
import { randomUuid } from "@/lib/pos/device";
import { productsFor, type SaleTab } from "../../sale-tabs";
import { useTill } from "../../till-context";
import { AskPanel } from "../AskPanel";
import { closingStep, type ClosingStepProps } from "../closing-step";
import { StepFrame } from "../frame";
import { CountRow } from "./CountRow";
import { MoreDialog } from "./MoreDialog";
import { COUNTS_LABEL, SEND_AFTER_MS } from "./send";

const AskedSchema = z.array(z.string());

const TABS: Array<{ value: SaleTab; label: string }> = [
  { value: "Todo", label: "Todo" },
  { value: "Fruta", label: "Fruta" },
  { value: "Verdura", label: "Verdura" },
  { value: "Hortaliza", label: "Hortaliza" },
  { value: "secos", label: "Secos" },
];

/** What "¿Seguro?" is being asked about; `before` comes back with "Cambiar". */
interface Question {
  name: string;
  answer: CountAnswer;
  before: CountAnswer | undefined;
}

function CountsStep({ day, info, draft, saveDraft, submit, onDone, say, current }: ClosingStepProps<CountDraft>) {
  const { shop, products, clock, outbox, rowOf, sales } = useTill();
  const tillOn = useFeature("till");
  const [asked, saveAsked] = useDraft(shop.id, day.day, "counts-asked", AskedSchema);
  const [question, setQuestion] = useState<Question | null>(null);
  const [more, setMore] = useState<string | null>(null);
  const [picking, setPicking] = useState<SaleTab | null>(null);

  // The products stand as they stood when the step was opened: nothing moves under a finger when the next poll comes.
  const [pinned] = useState(() => countList(day, info, draft ?? emptyCountDraft, products));
  const form: CountDraft = { ...(draft ?? emptyCountDraft), list: draft && draft.list.length > 0 ? draft.list : pinned };
  const list = countList(day, info, form, products);
  const mine = new Set(outbox.entries("counts", day.day).flatMap((e) => (e.event.kind === "counts" ? e.event.payload.items.map((i) => i.product_id) : [])));
  const rows = countRows({ day, info, draft: form, products, now: clock.now(), wrongBy: clock.wrongBy(), tillOn, mine });

  const key = draftKey(shop.id, day.day, "counts");
  /** As it is now, not as it was drawn: a send may have finished in between. */
  const latest = (): CountDraft => {
    const parsed = CountDraftSchema.safeParse(getBrowserDrafts().get(key));
    return parsed.success ? parsed.data : emptyCountDraft;
  };

  /** Everything answered goes, as one entry. A count never waits for an answer. */
  const send = async (): Promise<void> => {
    const going = latest();
    const payload = countPayload(going, day.count_list ?? going.list);
    if (payload === null) return;
    await submit({ kind: "counts", payload, label: { title: COUNTS_LABEL, detail: productsWord(payload.items.length) } });
    const rest = withoutSent(latest(), going.answers);
    const extra = rest.extra.filter((id) => !payload.items.some((i) => i.product_id === id));
    saveDraft(rest.answers.length === 0 && extra.length === 0 ? null : { ...rest, extra });
  };

  // After two minutes without a tap, and when the screen goes dark: a customer, or the tablet put away.
  const leftAlone = useEffectEvent(() => void send().catch(() => undefined));
  const taps = (draft?.answers ?? []).map((a) => a.id).join();
  useEffect(() => {
    if (taps === "") return;
    const timer = setTimeout(() => leftAlone(), SEND_AFTER_MS);
    return () => clearTimeout(timer);
  }, [taps]);
  useEffect(() => {
    const hidden = () => {
      if (document.visibilityState === "hidden") leftAlone();
    };
    document.addEventListener("visibilitychange", hidden);
    return () => document.removeEventListener("visibilitychange", hidden);
  }, []);

  const answer = (row: Row, grams: number, quarters: number | null) => {
    // The step stays open over 06:00: what is tapped then belongs to no closing.
    if (!current || closingDayAt(clock.now()) !== day.day) return;
    // The same key again, also the second tap of a double tap.
    if (row.chosen !== null && row.chosen.grams === grams && row.chosen.quarters === quarters) return;
    const id = row.product.id;
    const given: CountAnswer = { id: randomUuid(), product_id: id, grams, quarters, at: new Date().toISOString() };
    const before = latest().answers.find((a) => a.product_id === id);
    saveDraft(answered(form, list, given));
    // Once per product and evening, so that nobody can find the record by trying keys.
    if (!(asked ?? []).includes(id) && isOdd(grams, { product_id: id, crate: row.crate, row: rowOf(id), info, day, tillOn })) {
      saveAsked([...(asked ?? []), id]);
      setQuestion({ name: row.product.name, answer: given, before });
    }
  };

  const listo = async () => {
    await send();
    // Every product of the evening that has an answer, also those that went before.
    const n = rows.filter((r) => r.chosen !== null).length;
    if (n > 0) say?.(countedToast(n, sales.online && !sales.offline && !outbox.status.offline));
    onDone();
  };

  const opened = rows.find((r) => r.product.id === more);
  const shown = new Set(rows.map((r) => r.product.id));
  const others = picking === null ? [] : productsFor(picking, products, []).filter((p) => (p.sold_by ?? "weight") === "weight" && !shown.has(p.id));

  return (
    <StepFrame foot={{ quiet: [picking === null ? { label: "Contar otro", onPress: () => setPicking("Todo"), disabled: !current } : { label: "Volver", onPress: () => setPicking(null) }], action: { label: "Listo", onPress: () => void listo() } }}>
      {picking !== null ? (
        <>
          <p className="text-lg font-semibold">Toca el producto que quieres contar.</p>
          <SegmentedControl label="Categoría" size="lg" value={picking} onChange={setPicking} options={TABS} />
          <div className="grid grid-cols-[repeat(auto-fill,minmax(8rem,1fr))] gap-2">
            {others.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => {
                  saveDraft({ ...form, extra: [...form.extra, p.id] });
                  setPicking(null);
                }}
                className="flex flex-col overflow-hidden rounded-tile border border-line bg-surface text-left active:bg-canvas"
              >
                <ProductTile size="thumb" name={p.name} category={p.category_bracket} imageUrl={p.image_url} />
                <span className="px-2 py-1 text-base leading-5 font-semibold">{p.name}</span>
              </button>
            ))}
          </div>
        </>
      ) : (
        // Eight rows and "Listo" on one screen at 1280x800 and 1024x768.
        <div className="-my-3 flex flex-col gap-1">
          <div className="flex items-baseline justify-between gap-3">
            <div>
              <p className="text-lg">{current ? "Cuenta todo: en la tienda y en la cámara." : "Ya es otro día: se cuenta al cerrar."}</p>
              <InEnglish className="max-lg:hidden">Count what is left: one tap per product, in quarter crates.</InEnglish>
            </div>
            {rows.length > 0 && (
              <p role="status" className="num shrink-0 text-lg font-semibold">
                {countedText(rows)}
              </p>
            )}
          </div>
          {rows.length === 0 ? (
            <p className="text-lg text-ink-muted">Hoy no hay nada que contar. Si quieres, cuenta otro producto.</p>
          ) : (
            <ul className="divide-y divide-line rounded-card border border-line bg-surface">
              {rows.map((row) => (
                <CountRow key={row.product.id} row={row} locked={!current} onTap={(quarters) => answer(row, quarters === 0 ? 0 : gramsOfQuarters(quarters, row.crate ?? 0), quarters)} onMore={() => setMore(row.product.id)} />
              ))}
            </ul>
          )}
        </div>
      )}
      {opened && (
        <MoreDialog
          name={opened.product.name}
          crate={opened.crate}
          onClose={() => setMore(null)}
          onClear={
            form.answers.some((a) => a.product_id === opened.product.id)
              ? () => {
                  saveDraft(unanswered(latest(), opened.product.id));
                  setMore(null);
                }
              : undefined
          }
          onSave={(grams, quarters) => {
            setMore(null);
            answer(opened, grams, quarters);
          }}
        />
      )}
      {question && (
        <Modal open dismissible={false} onClose={() => setQuestion(null)} title="¿Seguro?">
          <AskPanel
            question={`${question.name}: ${answerWords(question.answer)}.`}
            text="Cuéntalo otra vez, en la tienda y en la cámara."
            answers={[
              {
                label: "Cambiar",
                onPress: () => {
                  saveDraft(unanswered(latest(), question.answer.product_id, question.before));
                  setQuestion(null);
                },
              },
              {
                label: "Sí, es así",
                onPress: () => {
                  const now = latest();
                  saveDraft({ ...now, answers: now.answers.map((a) => (a.id === question.answer.id ? { ...a, confirmed: true } : a)) });
                  setQuestion(null);
                },
              },
            ]}
            english="Are you sure? Count it again, in the shop and in the cold room."
          />
        </Modal>
      )}
    </StepFrame>
  );
}

export const countsStep = closingStep<CountDraft>({
  id: "counts",
  draftSchema: CountDraftSchema,
  unsaved: (draft) => (draft.answers.length > 0 ? "falta enviar lo contado" : null),
  // The list was pinned into the draft at the first tap.
  flush: (draft, _when, { day }) => {
    const payload = countPayload(draft, day.count_list ?? draft.list);
    return payload === null ? [] : [{ kind: "counts", payload, label: { title: COUNTS_LABEL, detail: productsWord(payload.items.length) } }];
  },
  Screen: CountsStep,
});
