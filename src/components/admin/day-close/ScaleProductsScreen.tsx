"use client";

import { CheckCircle2, ClipboardPaste, Plus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { Button } from "@/components/ui/Button";
import { ButtonLink } from "@/components/ui/ButtonLink";
import { Modal } from "@/components/ui/Modal";
import { Notice } from "@/components/ui/Notice";
import { segmentClass, segmentGroupClass } from "@/components/ui/SegmentedControl";
import { useDraft } from "@/hooks/useDraft";
import type { ListedProduct } from "@/lib/admin/scale-products-data";
import { loginHref } from "@/lib/auth/login-href";
import { SCALE_PRODUCTS_STEP } from "@/lib/client/owner-keys";
import { isSessionError, requestJson, type RequestError } from "@/lib/client/request";
import { ANSWER_NEEDED, QuestionSchema, TillEventAnswerSchema, type TillEventPayload } from "@/lib/closing/events";
import { knowsProducts, restOf } from "@/lib/closing/questions";
import {
  checkScale,
  draftOf,
  emptyRow,
  mergePasted,
  NOT_IN_HUERTA,
  overview,
  parsePasted,
  payloadOf,
  priceHint,
  ProductsDraftSchema,
  type Booked,
  type Check,
  type FormRow,
  type ProductsDraft,
  type ScaleCode,
  type ScaleForm,
  type ScaleProducts,
} from "@/lib/closing/scale-products";
import { cn } from "@/lib/cn";
import { formatCount, formatEur, formatKg, formatPercent, toCents } from "@/lib/money";

/**
 * "Productos de la balanza": the printed sums, then the lines, with what is still unexplained always in sight.
 * Kept in the browser at every key; Enter goes to the next field, and an empty weight skips its line.
 */

export interface ScaleProductsScreenProps {
  shopId: number;
  day: string;
  back: string;
  booked: Booked;
  source: Booked;
  codes: ScaleCode[];
  products: ListedProduct[];
  saved: boolean;
  removed: boolean;
}

type Payload = TillEventPayload<"scale_sales">;
type Answers = NonNullable<Payload["answers"]>;

/** Questions about the total itself. It is sent exactly as it stands, so they have been answered before. */
const STANDS: Partial<Record<string, Answers>> = {
  repeat: { repeat: "yes_today" },
  much_higher: { much_higher: "yes" },
  much_lower: { much_lower: "yes" },
  includes_previous: { includes_previous: "only_today" },
  skipped_day: { skipped_day: "only_today" },
  scale_missing: { scale_missing: "gone" },
};

const FIELD = "num min-h-16 w-full min-w-0 rounded-key border border-field bg-surface px-3 text-xl font-semibold text-ink placeholder:font-normal placeholder:text-ink-muted";

const SUMS = [
  { field: "articles", label: "Artículos distintos", unit: "", mode: "numeric" },
  { field: "grams", label: "Suma de pesos", unit: "kg", mode: "decimal" },
  { field: "amount", label: "Suma de importes", unit: "€", mode: "decimal" },
  { field: "noProduct", label: "Vendido sin artículo", unit: "€", mode: "decimal" },
  { field: "discounts", label: "Descuentos", unit: "€", mode: "decimal" },
  { field: "returns", label: "Devoluciones", unit: "€", mode: "decimal" },
] as const;

const euros = (cents: number) => formatEur(cents / 100);

/** One column of the rest: what one printed sum still lacks. */
function Rest({ label, value, format }: { label: string; value: number | null; format: (value: number) => string }) {
  return (
    <div className="min-w-0">
      <p className="text-sm text-white/75">{label}</p>
      <p className="num leading-6 font-bold">
        {value === null ? "–" : value === 0 ? "coincide" : <span>{`${value > 0 ? "faltan" : "sobran"} ${format(Math.abs(value))}`}</span>}
      </p>
    </div>
  );
}

export function ScaleProductsScreen({ shopId, day, back, booked, source, codes, products, saved, removed }: ScaleProductsScreenProps) {
  const router = useRouter();
  const byId = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);
  const [initial] = useState(() => draftOf(booked, source, codes, byId));
  const [draft, saveDraft, clearDraft] = useDraft(shopId, day, SCALE_PRODUCTS_STEP, ProductsDraftSchema);
  const [notStored, setNotStored] = useState(false);
  const [done, setDone] = useState<{ lines: number; detail: boolean } | null>(null);

  // What was sent and has arrived meanwhile (the answer got lost): the draft has done its work.
  const arrived = draft?.sending?.id === booked.id;
  useEffect(() => {
    if (arrived) clearDraft();
  }, [arrived, clearDraft]);

  const own = arrived ? null : draft;
  const changedSince = own !== null && own.bookingId !== booked.id;
  const form: ProductsDraft = {
    bookingId: booked.id,
    sending: own?.sending,
    // The scales are those of the total in force; what was typed for one of them stays with it.
    scales: initial.scales.map((s) => own?.scales.find((d) => d.no === s.no) ?? s),
  };
  const [active, setActive] = useState(form.scales[0]?.no ?? 1);
  const current = form.scales.find((s) => s.no === active) ?? form.scales[0];

  const keep = (next: ProductsDraft) => setNotStored(!saveDraft(next));
  const edit = (to: Partial<ScaleForm>) => keep({ ...form, scales: form.scales.map((s) => (s.no === current.no ? { ...s, ...to } : s)) });

  useEffect(() => {
    if (!notStored) return;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [notStored]);

  // -- the codes this shop knows, with those chosen on this screen ------------
  const known = useMemo(() => new Map(codes.map((c) => [c.code, c.product])), [codes]);
  const codeMap = new Map(known);
  for (const s of form.scales) for (const r of s.rows) if (r.code.trim() !== "" && r.product !== "") codeMap.set(r.code.trim(), r.product);

  /** There is always one empty line to go on with. */
  const withBlank = (rows: FormRow[]) => {
    const last = rows.at(-1);
    return last && last.code === "" && last.product === "" && last.qty === "" && last.amount === "" ? rows : [...rows, emptyRow()];
  };
  const editRow = (key: string, to: Partial<FormRow>) =>
    edit({
      rows: withBlank(
        current.rows.map((r) => {
          if (r.key !== key) return r;
          const next = { ...r, ...to };
          if (to.code !== undefined) {
            // A code says its product. One that was filled in by the old code goes with it.
            const fits = codeMap.get(to.code.trim());
            if (fits !== undefined) next.product = fits;
            else if (r.product === codeMap.get(r.code.trim())) next.product = "";
          }
          return next;
        }),
      ),
    });
  const removeRow = (key: string) => edit({ rows: withBlank(current.rows.filter((r) => r.key !== key)) });

  // -- the keyboard -----------------------------------------------------------
  const sheet = useRef<HTMLDivElement>(null);
  const onEnter = (event: KeyboardEvent<HTMLDivElement>) => {
    const target = event.target as HTMLInputElement;
    if (event.key !== "Enter" || !target.dataset.flow) return;
    event.preventDefault();
    const fields = [...(sheet.current?.querySelectorAll<HTMLInputElement>("[data-flow]") ?? [])];
    const line = target.dataset.line;
    // An empty weight or number of units: this product is not on the paper.
    const skipLine = target.dataset.flow === "qty" && target.value.trim() === "";
    const next = fields.slice(fields.indexOf(target) + 1).find((f) => {
      if (skipLine && f.dataset.line === line) return false;
      // A code or a product that is there already needs no second look.
      return !((f.dataset.flow === "code" || f.dataset.flow === "product") && f.value !== "");
    });
    next?.focus();
    next?.scrollIntoView({ block: "center" });
  };

  // -- the paste --------------------------------------------------------------
  const [pasting, setPasting] = useState<string | null>(null);
  const [skipped, setSkipped] = useState<string[]>([]);
  const paste = (text: string) => {
    const read = parsePasted(text);
    if (read.rows.length > 0) edit({ rows: withBlank(mergePasted(current.rows, read.rows, codeMap)) });
    setSkipped(read.skipped);
    setPasting(read.rows.length === 0 ? text : null);
  };

  // -- the sums ---------------------------------------------------------------
  const checks = new Map<number, Check>(form.scales.map((s) => [s.no, checkScale(s, booked.scales.find((b) => b.no === s.no)?.total ?? 0, byId)]));
  const check = checks.get(current.no)!;
  const rest = overview(check, current);
  const several = form.scales.length > 1;
  const filled = form.scales.filter((s) => !checks.get(s.no)!.untouched);
  const stuck = filled.find((s) => checks.get(s.no)!.blocker !== null);
  const waits = filled.length === 0 ? "Falta escribir lo que pone el papel." : stuck ? `${several ? `Balanza ${stuck.no}. ` : ""}${checks.get(stuck.no)!.blocker}` : null;

  const ready = new Map<number, ScaleProducts>(filled.flatMap((s) => (checks.get(s.no)!.products ? [[s.no, checks.get(s.no)!.products!] as const] : [])));
  const lines = [...ready.values()].reduce((n, p) => n + p.rows.length, 0);
  const without = booked.scales.filter((s) => !s.unused && !ready.has(s.no)).map((s) => s.no);
  const takings = booked.scales.reduce((sum, s) => sum + toCents(s.total ?? 0), 0);
  // The rule that says whether the day is then known product by product: the same as the server's.
  const detail = waits === null && knowsProducts(payloadOf(booked, ready, {}));
  const missing = [...ready].map(([no, p]) => ({ no, ...restOf(p, booked.scales.find((s) => s.no === no)?.total ?? 0) })).filter((r) => r.amount !== 0 || r.grams !== 0 || r.takings !== 0);

  // The tenth is of each scale's own takings.
  const outsideWords = filled.flatMap((s) => {
    const { outsideCents, totalCents } = checks.get(s.no)!;
    if (outsideCents === 0) return [];
    const share = formatPercent(Math.round((outsideCents * 100) / Math.max(1, totalCents)));
    return [`${several ? `Balanza ${s.no}. ` : ""}Sin artículo conocido: ${euros(outsideCents)}, el ${share} de lo cobrado.`];
  });
  const verdict =
    waits !== null
      ? null
      : detail
        ? "El stock baja lo que dicen las líneas y el día queda producto por producto."
        : without.length > 0
          ? `${without.length === 1 ? `La balanza ${without[0]} va` : "Hay balanzas"} sin productos: el día se queda como total. El stock baja solo lo que dicen las líneas.`
          : "Más de una décima parte no tiene artículo conocido: las líneas se guardan y el stock baja lo que dicen, pero el día se queda como total.";

  // -- saving -----------------------------------------------------------------
  const [asking, setAsking] = useState<"confirm" | "mixed" | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<RequestError | null>(null);

  const send = async (extra: Answers) => {
    setBusy(true);
    setError(null);
    const answers: Answers = { ...extra, ...(missing.length > 0 ? { unexplained: "accept" as const } : {}) };
    let last = form.sending;
    for (let tries = 0; tries < 8; tries += 1) {
      const payload = payloadOf(booked, ready, answers);
      const text = JSON.stringify(payload);
      // The same entry again keeps its id and time, so that it can never be booked twice.
      const sending = last?.payload === text ? last : { id: crypto.randomUUID(), at: new Date().toISOString(), payload: text };
      last = sending;
      keep({ ...form, sending });
      const result = await requestJson("/api/pos/events", {
        method: "POST",
        timeoutMs: 30_000,
        schema: TillEventAnswerSchema,
        json: { event_id: sending.id, shop_id: shopId, day, occurred_at: sending.at, sent_at: new Date().toISOString(), unsent_sales: 0, kind: "scale_sales", payload },
      });
      if (result.ok) {
        clearDraft();
        setAsking(null);
        setBusy(false);
        setDone({ lines, detail: knowsProducts(payload) });
        router.refresh();
        return;
      }
      const question = result.code === ANSWER_NEEDED ? QuestionSchema.safeParse(result.details) : null;
      if (question?.success) {
        const stands = STANDS[question.data.question];
        if (stands) {
          Object.assign(answers, stands);
          continue;
        }
        if (question.data.question === "mixed") {
          Object.assign(extra, answers);
          setBusy(false);
          setAsking("mixed");
          return;
        }
        setError({ code: result.code, message: "El total de este día ha cambiado mientras escribías. Vuelve a abrir la página: lo escrito se queda." });
      } else setError(result);
      break;
    }
    setAsking(null);
    setBusy(false);
  };

  if (done) {
    return (
      <div className="mt-4 flex max-w-[40rem] flex-col items-start gap-4" role="status">
        <p className="flex items-center gap-2 text-xl font-bold">
          <CheckCircle2 className="size-7 shrink-0 text-primary" aria-hidden />
          {formatCount(done.lines, { one: "línea guardada", other: "líneas guardadas" })}.
        </p>
        <p className="text-lg">{done.detail ? "El día queda producto por producto." : "Las líneas están guardadas y el stock ha bajado lo que dicen. El día se queda como total."}</p>
        <ButtonLink href={back} variant="primary">
          Volver al cierre
        </ButtonLink>
      </div>
    );
  }

  const sumField = (s: (typeof SUMS)[number]) => (
    <label key={s.field} className="flex min-w-0 flex-col gap-1">
      <span className="text-sm font-semibold text-ink-muted">
        {s.label}
        {s.unit && `, ${s.unit}`}
      </span>
      <input data-flow="sum" data-line={s.field} inputMode={s.mode} enterKeyHint="next" autoComplete="off" className={FIELD} value={current[s.field]} onChange={(e) => edit({ [s.field]: e.target.value })} />
    </label>
  );
  const categories = [...new Set(products.map((p) => p.category))];
  const total = booked.scales.find((s) => s.no === current.no)?.total ?? 0;

  return (
    <div ref={sheet} onKeyDown={onEnter} className="mt-3 max-w-[62rem] pb-4">
      <p className="num text-lg">
        Total cobrado{several ? ` en la balanza ${current.no}` : ""}: <strong>{formatEur(total)}</strong>. Cada línea, como sale en el papel. Para cada noche basta el total.
      </p>

      <div className="mt-3 flex max-w-[40rem] flex-col gap-2">
        {removed && <Notice tone="warn">El total se cambió después de apuntar los productos y se quitaron. Están aquí abajo: revísalos y guárdalos otra vez.</Notice>}
        {saved && <Notice tone="info">Este día ya tiene productos. Al guardar, se quitan los de antes y valen estos.</Notice>}
        {changedSince && <Notice tone="warn">El total de este día ha cambiado desde que empezaste. Lo escrito sigue aquí: compáralo con el total de ahora.</Notice>}
        {notStored && <Notice tone="warn">Este navegador no guarda lo escrito: no cierres la ventana hasta guardar.</Notice>}
      </div>

      {several && (
        <div role="group" aria-label="Balanza" className={cn(segmentGroupClass({}), "mt-4")}>
          {form.scales.map((s) => (
            <button key={s.no} type="button" aria-pressed={s.no === current.no} className={segmentClass({ selected: s.no === current.no })} onClick={() => setActive(s.no)}>
              Balanza {s.no}
            </button>
          ))}
        </div>
      )}

      {/* Not held on a phone: there it covers the fields being filled in; what is missing is said again beside the green key. */}
      <div aria-label="Sin explicar" role="group" className="top-[var(--demo-strip,0px)] z-10 sm:sticky mt-4 grid grid-cols-2 gap-x-4 gap-y-1 rounded-card bg-pizarra px-4 py-2 text-white sm:grid-cols-4">
        <Rest label="Artículos" value={rest.articles} format={(n) => String(n)} />
        <Rest label="Peso" value={rest.grams} format={formatKg} />
        <Rest label="Suma de importes" value={rest.amount} format={euros} />
        <Rest label="Total cobrado" value={rest.takings} format={euros} />
      </div>

      <h2 className="mt-5 mb-2 text-xl font-bold">Las sumas del papel</h2>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{SUMS.map(sumField)}</div>

      <h2 className="mt-6 mb-1 text-xl font-bold">Las líneas</h2>
      <p className="text-ink-muted">El primer número de cada línea del papel son las operaciones: no lo pongas. Con Intro pasas al siguiente; con el peso vacío saltas la línea.</p>
      <div aria-hidden className="mt-2 hidden grid-cols-[6rem_minmax(0,1fr)_8rem_8rem_4rem] gap-3 text-sm font-semibold text-ink-muted md:grid">
        <span>Código</span>
        <span>Producto</span>
        <span className="text-right">Peso o unidades</span>
        <span className="text-right">Importe, €</span>
      </div>
      <ol className="mt-1 divide-y divide-line border-y border-line">
        {current.rows.map((r, i) => {
          const product = byId.get(r.product);
          const unit = product ? product.unit : r.byUnit === true;
          const name = r.code.trim() === "" ? `línea ${i + 1}` : `código ${r.code.trim()}`;
          const hint = priceHint(r, product);
          const wrong = check.blockerRow === r.key && (r.qty !== "" && r.amount !== "");
          const unknown = r.code.trim() !== "" && r.product === "";
          return (
            <li key={r.key} className="grid grid-cols-[6rem_minmax(0,1fr)_4rem] gap-x-3 gap-y-2 py-2 md:grid-cols-[6rem_minmax(0,1fr)_8rem_8rem_4rem]">
              <input
                data-flow="code"
                data-line={r.key}
                aria-label={`Código, ${name}`}
                placeholder="Código"
                inputMode="numeric"
                enterKeyHint="next"
                autoComplete="off"
                className={cn(FIELD, "col-start-1")}
                value={r.code}
                onChange={(e) => editRow(r.key, { code: e.target.value })}
                onPaste={(e) => {
                  const text = e.clipboardData.getData("text");
                  if (!/[\n\t ;]/.test(text.trim())) return;
                  e.preventDefault();
                  paste(text);
                }}
              />
              {/* On a phone the name has a row of its own: beside the code it was cut. */}
              <div className="col-span-3 min-w-0 md:col-span-1">
                <select data-flow="product" data-line={r.key} aria-label={`Producto, ${name}`} className={cn(FIELD, "text-lg", r.product === "" && "font-normal text-ink-muted")} value={r.product} onChange={(e) => editRow(r.key, { product: e.target.value })}>
                  <option value="">{unknown ? `¿Qué producto es el ${r.code.trim()}?` : "Producto"}</option>
                  <option value={NOT_IN_HUERTA}>No está en Huerta</option>
                  {categories.map((category) => (
                    <optgroup key={category} label={category}>
                      {products
                        .filter((p) => p.category === category)
                        .map((p) => (
                          <option key={p.id} value={p.id}>
                            {p.name}
                          </option>
                        ))}
                    </optgroup>
                  ))}
                </select>
              </div>
              <div className="col-span-3 grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_4rem] gap-3 md:contents">
                <div className="flex min-w-0 gap-2">
                  <input
                    data-flow="qty"
                    data-line={r.key}
                    aria-label={`${unit ? "Unidades" : "Peso en kg"}, ${name}`}
                    placeholder={unit ? "uds" : "kg"}
                    inputMode={unit ? "numeric" : "decimal"}
                    enterKeyHint="next"
                    autoComplete="off"
                    className={cn(FIELD, "text-right")}
                    value={r.qty}
                    onChange={(e) => editRow(r.key, { qty: e.target.value })}
                  />
                </div>
                <input data-flow="amount" data-line={r.key} aria-label={`Importe en euros, ${name}`} placeholder="€" inputMode="decimal" enterKeyHint="next" autoComplete="off" className={cn(FIELD, "text-right")} value={r.amount} onChange={(e) => editRow(r.key, { amount: e.target.value })} />
                <button type="button" aria-label={`Quitar la ${name}`} className="flex size-16 items-center justify-center rounded-key text-ink-muted active:bg-line" onClick={() => removeRow(r.key)}>
                  <Trash2 className="size-6" aria-hidden />
                </button>
              </div>
              {(r.product === NOT_IN_HUERTA || hint || wrong) && (
                <div className="col-span-full flex flex-wrap items-center gap-x-3 gap-y-1">
                  {r.product === NOT_IN_HUERTA && (
                    <label className="flex min-h-16 items-center gap-3 text-base">
                      <input type="checkbox" className="size-6" checked={r.byUnit === true} onChange={(e) => editRow(r.key, { byUnit: e.target.checked })} />
                      Se vende por unidades
                    </label>
                  )}
                  {wrong && <p className="font-semibold text-alert-ink">{check.blocker}</p>}
                  {hint && !wrong && <p className="num text-warn-ink">{hint} ¿Precio antiguo, oferta o descuento?</p>}
                </div>
              )}
            </li>
          );
        })}
      </ol>
      <div className="mt-3 flex flex-wrap gap-3">
        <Button icon={<Plus className="size-6" aria-hidden />} onClick={() => edit({ rows: [...current.rows, emptyRow()] })}>
          Otra línea
        </Button>
        <Button icon={<ClipboardPaste className="size-6" aria-hidden />} aria-expanded={pasting !== null} onClick={() => setPasting((text) => (text === null ? "" : null))}>
          Pegar lista
        </Button>
      </div>
      {pasting !== null && (
        <div className="mt-3 flex max-w-[40rem] flex-col items-start gap-2">
          <label className="w-full text-ink-muted">
            Una línea por producto: código, peso o unidades, importe.
            <textarea className="num mt-1 block h-40 w-full rounded-key border border-field bg-surface p-3 text-lg text-ink" value={pasting} onChange={(e) => setPasting(e.target.value)} />
          </label>
          <Button onClick={() => paste(pasting)} disabled={pasting.trim() === ""}>
            Poner las líneas
          </Button>
        </div>
      )}
      {skipped.length > 0 && (
        <p role="status" className="num mt-2 text-warn-ink">
          No se han entendido: {skipped.slice(0, 5).join(" | ")}
          {skipped.length > 5 && ` y ${skipped.length - 5} más`}.
        </p>
      )}

      <div className="mt-6 flex max-w-[40rem] flex-col items-start gap-2 border-t border-line pt-4">
        {check.warnings.map((w) => (
          <p key={w} className="text-warn-ink">
            {w}
          </p>
        ))}
        {outsideWords.map((words) => (
          <p key={words} className="num font-semibold">
            {words}
          </p>
        ))}
        {outsideWords.length > 0 && <p className="text-ink-muted">Si pasa de una décima parte de lo cobrado, las líneas se guardan pero el día se queda como total.</p>}
        {verdict && <p className={cn("text-lg", !detail && "font-semibold text-warn-ink")}>{verdict}</p>}
        {error && (
          <Notice tone="error" title="No se ha guardado">
            {error.message} Lo escrito se queda en este aparato.
            {isSessionError(error) && (
              <p>
                <a className="font-semibold underline" href={loginHref(`/admin/cierre/productos?tienda=${shopId}&dia=${day}`)}>
                  Entrar otra vez
                </a>
              </p>
            )}
          </Notice>
        )}
        <Button variant="primary" size="lg" disabled={waits !== null} loading={busy && asking === null} onClick={() => setAsking("confirm")}>
          Guardar productos
        </Button>
        {waits && <p className="num text-ink-muted">{waits}</p>}
      </div>

      <Modal
        open={asking === "confirm"}
        onClose={() => setAsking(null)}
        dismissible={!busy}
        title={`¿Guardar ${formatCount(lines, { one: "línea", other: "líneas" })}?`}
        footer={
          <div className="flex flex-wrap justify-end gap-3">
            <Button onClick={() => setAsking(null)} disabled={busy}>
              Seguir mirando
            </Button>
            <Button variant="primary" loading={busy} onClick={() => void send({})}>
              {missing.length > 0 ? "Guardar así" : "Guardar productos"}
            </Button>
          </div>
        }
      >
        <div className="flex flex-col gap-2 text-lg">
          <p className="num">El total del día sigue en {euros(takings)}.</p>
          {missing.map((m) => (
            <p key={m.no} className="num font-semibold text-warn-ink">
              {several && `Balanza ${m.no}. `}Queda sin explicar: {[m.grams !== 0 && formatKg(Math.abs(m.grams)), (m.amount !== 0 || m.takings !== 0) && formatEur(Math.abs(m.takings || m.amount))].filter(Boolean).join(" y ")}.
            </p>
          ))}
          {outsideWords.map((words) => (
            <p key={words} className="num">
              {words}
            </p>
          ))}
          {verdict && <p>{verdict}</p>}
          {saved && <p>Los productos que había se quitan y valen estos.</p>}
        </div>
      </Modal>
      <Modal
        open={asking === "mixed"}
        onClose={() => setAsking(null)}
        dismissible={!busy}
        title="Ese día la tablet también vendió"
        footer={
          <div className="flex flex-wrap justify-end gap-3">
            <Button onClick={() => setAsking(null)} disabled={busy}>
              No, es lo mismo
            </Button>
            <Button variant="primary" loading={busy} onClick={() => void send({ mixed: "different_sales" })}>
              Sí, son otras
            </Button>
          </div>
        }
      >
        <p className="text-lg">¿Lo de la balanza son otras ventas? Si es lo mismo que lo de la tablet, no lo guardes y anula el total en el cierre.</p>
      </Modal>
    </div>
  );
}
