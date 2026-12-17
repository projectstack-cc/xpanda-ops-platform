"use client";
// coa-02: upload supplier COAs (PDF) → review → save to inventory. Managers only. Each PDF is one
// delivery and one card, saved on its own; each page is one lot and one row. PDFs are parsed here in the
// browser (pdf.js + lib/productionCoa); the server stores the values reviewed on this screen. A page that
// can't be read stays as a blank row to fill in, and a repeated page is never dropped without the manager
// choosing (see repeatedPages). Mounted only while open, so every opening starts clean.
import { useRef, useState, type ReactNode } from "react";
import { AlertTriangle, CheckCircle2, FileUp, Plus } from "lucide-react";
import Modal from "@/components/Modal";
import { useLang } from "@/components/lang";
import { loadPdfJs } from "@/lib/pdfjs";
import {
  BAG_SIZE, MAX_DELIVERY_KG, groupRows, parseCoaPage, repeatedPages, totalKg,
  type CoaLine, type CoaSupplier, type CoaTextItem,
} from "@/lib/productionCoa";
import type { OptionsData } from "./fields";
import { BTN_GHOST, BTN_PRIMARY, FIELD_CLASS, FormError, LABEL_CLASS, type DescribeError } from "./ui";

interface Props {
  onClose: () => void;
  options: OptionsData;
  onOptionsChanged: () => void;
  onSaved: (lots: number, bags: number) => void;
  describeError: DescribeError;
}

interface Row {
  line: CoaLine; // as read from the page; never edited
  include: boolean;
  beadType: string;
  lotNo: string;
  bags: string;
  keptRepeat: string | null; // the repeat the manager chose to keep; stale once the lot changes
}

interface Card {
  id: string;
  file: File;
  status: "reading" | "failed" | "ready" | "saving" | "saved";
  error: string | null;
  // null = follow the included pages; a string = typed by the manager.
  supplier: string | null;
  deliveryNo: string | null;
  poNo: string | null;
  confirmedKg: number | null; // the over-a-full-truck total that was confirmed
  rows: Row[];
  saved: { lots: number; bags: number } | null;
}

const SUPPLIERS: string[] = Object.keys(BAG_SIZE);
const MAX_TEXT = 60;

// translate() has no {var} filling — replace {name} tokens locally.
function fmt(s: string, vars: Record<string, string | number>): string {
  return s.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}
const num = (n: number) => n.toLocaleString("en-US");
const pct = (n: number | null) => (n === null ? "—" : `${n}%`);

function bagCount(s: string): number | null {
  const n = Number(s);
  return s.trim() && Number.isInteger(n) && n >= 1 && n <= 100 ? n : null;
}

async function readCoa(file: File): Promise<CoaLine[]> {
  const lib = await loadPdfJs();
  const pdf = await lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) }).promise;
  try {
    const lines: CoaLine[] = [];
    for (let n = 1; n <= pdf.numPages; n++) {
      let items: CoaTextItem[] = [];
      try {
        const content = await (await pdf.getPage(n)).getTextContent();
        items = content.items.flatMap((it) =>
          "str" in it ? [{ str: it.str, x: it.transform[4], y: it.transform[5] }] : []
        );
      } catch {
        // leave the page blank: it shows as "couldn't read" and is filled in by hand
      }
      lines.push(parseCoaPage(groupRows(items), n));
    }
    return lines;
  } finally {
    await pdf.destroy();
  }
}

function firstValue(rows: Row[], get: (l: CoaLine) => string | null): string {
  for (const r of rows) {
    const v = get(r.line);
    if (v) return v;
  }
  return "";
}

// Everything the review shows or blocks on, recomputed from the included rows on every render.
function review(card: Card, options: OptionsData, addedTypes: Record<string, string[]>) {
  const included = card.rows.filter((r) => r.include);
  const supplier = card.supplier ?? firstValue(included, (l) => l.supplier);
  const deliveryNo = card.deliveryNo ?? firstValue(included, (l) => l.delivery_no);
  const poNo = card.poNo ?? firstValue(included, (l) => l.po_no);
  const types = Array.from(new Set([...(options.bead_types[supplier] ?? []), ...(addedTypes[supplier] ?? [])]));

  const lines: CoaLine[] = included.map((r) => ({
    ...r.line,
    supplier: (supplier || null) as CoaSupplier | null,
    delivery_no: deliveryNo,
    lot_no: r.lotNo.trim() || null,
    bags: bagCount(r.bags),
  }));
  // Flagged page → the earlier page it repeats.
  const repeats = new Map<number, number>();
  for (const page of repeatedPages(lines)) {
    const me = lines.find((l) => l.page === page)!;
    const first = lines.find((l) => l.lot_no === me.lot_no && l.weight === me.weight)!;
    repeats.set(page, first.page);
  }
  const repeatKey = (r: Row) => `${repeats.get(r.line.page)}|${r.lotNo.trim()}`;

  const distinct = (get: (l: CoaLine) => string | null) =>
    new Set(included.map((r) => get(r.line)).filter(Boolean)).size;
  const mixed = distinct((l) => l.supplier) > 1 || distinct((l) => l.delivery_no) > 1;
  const kg = totalKg(lines);
  const bags = lines.reduce((s, l) => s + (l.bags ?? 0), 0);
  const over = kg > MAX_DELIVERY_KG;

  const rowsOk = included.every(
    (r) =>
      r.lotNo.trim() && types.includes(r.beadType) && bagCount(r.bags) !== null &&
      (!repeats.has(r.line.page) || r.keptRepeat === repeatKey(r))
  );
  const canSave =
    included.length > 0 && !!supplier && !!deliveryNo.trim() && rowsOk && !mixed && (!over || card.confirmedKg === kg);

  return { included, supplier, deliveryNo, poNo, types, repeats, repeatKey, mixed, kg, bags, over, canSave };
}

function Flag({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-start gap-2 rounded border border-[var(--warn-border)] bg-[var(--warn-bg)] text-[var(--warn-text)] px-3 py-2 text-sm">
      <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden="true" />
      <div className="min-w-0 flex-1 space-y-2">{children}</div>
    </div>
  );
}

export default function CoaUploadModal({ onClose, options, onOptionsChanged, onSaved, describeError }: Props) {
  const { t } = useLang();
  const fileInput = useRef<HTMLInputElement>(null);
  const [cards, setCards] = useState<Card[]>([]);
  const [addedTypes, setAddedTypes] = useState<Record<string, string[]>>({});
  const [addingType, setAddingType] = useState(false);

  const busy = cards.some((c) => c.status === "saving");
  const suppliers = options.suppliers.filter((s) => SUPPLIERS.includes(s));

  function patchCard(id: string, patch: Partial<Card>) {
    setCards((cur) => cur.map((c) => (c.id === id ? { ...c, ...patch } : c)));
  }
  function patchRow(id: string, page: number, patch: Partial<Row>) {
    setCards((cur) =>
      cur.map((c) =>
        c.id === id ? { ...c, rows: c.rows.map((r) => (r.line.page === page ? { ...r, ...patch } : r)) } : c
      )
    );
  }

  async function handleFiles(files: File[]) {
    const added: Card[] = files.map((file) => ({
      id: crypto.randomUUID(), file, status: "reading", error: null, supplier: null, deliveryNo: null, poNo: null,
      confirmedKg: null, rows: [], saved: null,
    }));
    setCards((cur) => [...cur, ...added]);
    for (const c of added) {
      try {
        const lines = await readCoa(c.file);
        patchCard(c.id, {
          status: "ready",
          rows: lines.map((line) => ({
            line, include: true, beadType: line.bead_type ?? "", lotNo: line.lot_no ?? "",
            bags: line.bags === null ? "" : String(line.bags), keptRepeat: null,
          })),
        });
      } catch {
        patchCard(c.id, { status: "failed" });
      }
    }
  }

  async function handleAddType(card: Card, supplier: string, value: string) {
    setAddingType(true);
    patchCard(card.id, { error: null });
    try {
      const res = await fetch("/v2/api/production/manage/options", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ kind: "bead_type", value, grp: supplier }),
      });
      const data = await res.json();
      if (!data.ok && data.error !== "option_exists") {
        patchCard(card.id, { error: t("production.toast.addOptionFailed") });
        return;
      }
      const name: string = data.value ?? value;
      if (!data.ok) {
        // Already in the table: someone else just added it, or it was retired (and still can't be saved).
        const cur = await (await fetch("/v2/api/production/options")).json();
        if (!cur.ok || !(cur.bead_types?.[supplier] ?? []).includes(name)) {
          patchCard(card.id, { error: fmt(t("production.coa.typeRetired"), { type: name }) });
          return;
        }
      }
      setAddedTypes((cur) => ({ ...cur, [supplier]: [...(cur[supplier] ?? []), name] }));
      setCards((cur) =>
        cur.map((c) =>
          c.id === card.id
            ? { ...c, rows: c.rows.map((r) => (r.beadType === value ? { ...r, beadType: name } : r)) }
            : c
        )
      );
      onOptionsChanged();
    } catch {
      patchCard(card.id, { error: t("production.toast.networkError") });
    } finally {
      setAddingType(false);
    }
  }

  async function handleSave(card: Card) {
    const v = review(card, options, addedTypes);
    if (!v.canSave) return;
    patchCard(card.id, { status: "saving", error: null });
    const form = new FormData();
    form.append("file", card.file);
    form.append(
      "meta",
      JSON.stringify({
        bead_supplier: v.supplier,
        delivery_no: v.deliveryNo.trim(),
        po_no: v.poNo.trim(),
        page_count: card.rows.length,
        lines: v.included.map((r) => ({
          page_no: r.line.page,
          bead_type: r.beadType,
          lot_no: r.lotNo.trim(),
          weight: r.line.weight,
          weight_unit: r.line.weight_unit,
          bags: bagCount(r.bags),
          pentane_pct: r.line.pentane_pct,
          moisture_pct: r.line.moisture_pct,
        })),
      })
    );
    try {
      const res = await fetch("/v2/api/production/manage/coa", { method: "POST", body: form });
      const data = await res.json();
      if (data.ok) {
        patchCard(card.id, { status: "saved", saved: { lots: data.lots, bags: data.bags } });
        onSaved(data.lots, data.bags);
      } else {
        const msg = describeError(data.error, "production.coa.saveFailed");
        // The detail names the lot that clashed.
        patchCard(card.id, {
          status: "ready",
          error: data.error === "lot_conflict" && data.detail ? `${msg} (${data.detail})` : msg,
        });
      }
    } catch {
      patchCard(card.id, { status: "ready", error: t("production.toast.networkError") });
    }
  }

  function renderRow(card: Card, r: Row, v: ReturnType<typeof review>) {
    const page = r.line.page;
    const patch = (p: Partial<Row>) => patchRow(card.id, page, p);
    const dim = r.include ? "" : " opacity-50";
    const unreadable = r.line.issues.includes("unreadable");
    const typeKnown = v.types.includes(r.beadType);
    const needs: string[] = [];
    if (r.include) {
      if (!r.lotNo.trim()) needs.push("production.coa.needLot");
      if (!r.beadType) needs.push("production.coa.needType");
      if (bagCount(r.bags) === null) {
        needs.push(r.line.issues.includes("bags_not_whole") ? "production.coa.bagsNotWhole" : "production.coa.needBags");
      }
    }
    const firstPage = r.include ? v.repeats.get(page) : undefined;
    const kept = r.keptRepeat === v.repeatKey(r);

    return (
      <li key={page} className="border border-border rounded p-3 space-y-2">
        <div className="grid grid-cols-2 sm:grid-cols-[6rem_minmax(0,1fr)_minmax(0,1.3fr)_4.5rem_5.5rem_4rem_4.5rem] gap-x-3 gap-y-2 sm:items-end">
          <label className="col-span-2 sm:col-span-1 flex items-center gap-2 min-h-[44px] cursor-pointer text-sm font-semibold text-text">
            <input
              type="checkbox"
              className="w-5 h-5 cursor-pointer"
              checked={r.include}
              onChange={(e) => patch({ include: e.target.checked, keptRepeat: null })}
            />
            {fmt(t("production.coa.page"), { n: page })}
          </label>
          <label className={"block min-w-0" + dim}>
            <span className={LABEL_CLASS}>{t("production.newSheet.beadType")}</span>
            <select
              className={FIELD_CLASS + " cursor-pointer"}
              disabled={!r.include}
              value={r.beadType}
              onChange={(e) => patch({ beadType: e.target.value })}
            >
              <option value="">{t("production.newSheet.selectPlaceholder")}</option>
              {r.beadType && !typeKnown && <option value={r.beadType}>{r.beadType}</option>}
              {v.types.map((x) => (
                <option key={x} value={x}>
                  {x}
                </option>
              ))}
            </select>
          </label>
          <label className={"block min-w-0" + dim}>
            <span className={LABEL_CLASS}>{t("production.field.lotNo")}</span>
            <input
              className={FIELD_CLASS + " font-mono"}
              disabled={!r.include}
              maxLength={MAX_TEXT}
              value={r.lotNo}
              onChange={(e) => patch({ lotNo: e.target.value })}
            />
          </label>
          <label className={"block min-w-0" + dim}>
            <span className={LABEL_CLASS}>{t("production.bead.bags")}</span>
            <input
              type="number"
              min={1}
              max={100}
              step={1}
              inputMode="numeric"
              className={FIELD_CLASS + " font-mono tabular-nums"}
              disabled={!r.include}
              value={r.bags}
              onChange={(e) => patch({ bags: e.target.value })}
            />
          </label>
          {[
            ["production.coa.weight", r.line.weight === null ? "—" : `${num(r.line.weight)} ${r.line.weight_unit}`],
            ["production.coa.pentane", pct(r.line.pentane_pct)],
            ["production.coa.moisture", pct(r.line.moisture_pct)],
          ].map(([key, value]) => (
            <div key={key} className={"min-w-0" + dim}>
              <span className={LABEL_CLASS}>{t(key)}</span>
              <span className="flex items-center sm:min-h-[44px] text-sm text-text font-mono tabular-nums">{value}</span>
            </div>
          ))}
        </div>

        {r.include && (unreadable || needs.length > 0) && (
          <Flag>
            {unreadable && <p className="font-semibold">{t("production.coa.unreadable")}</p>}
            {needs.map((k) => (
              <p key={k}>{t(k)}</p>
            ))}
          </Flag>
        )}
        {r.include && r.beadType && v.supplier && !typeKnown && (
          <Flag>
            <p>{fmt(t("production.coa.typeUnknown"), { type: r.beadType, supplier: v.supplier })}</p>
            <button
              type="button"
              className={BTN_GHOST + " inline-flex items-center gap-2"}
              disabled={addingType}
              onClick={() => handleAddType(card, v.supplier, r.beadType)}
            >
              <Plus size={16} aria-hidden="true" />
              {fmt(t("production.coa.addType"), { type: r.beadType })}
            </button>
          </Flag>
        )}
        {firstPage !== undefined && (
          <Flag>
            <p>{fmt(t("production.coa.repeat"), { n: firstPage })}</p>
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                aria-pressed={kept}
                className={BTN_GHOST + " inline-flex items-center gap-2"}
                onClick={() => patch({ keptRepeat: v.repeatKey(r) })}
              >
                {kept && <CheckCircle2 size={16} aria-hidden="true" />}
                {t("production.coa.keepBoth")}
              </button>
              <button type="button" className={BTN_GHOST} onClick={() => patch({ include: false, keptRepeat: null })}>
                {t("production.coa.removePage")}
              </button>
            </div>
          </Flag>
        )}
      </li>
    );
  }

  function renderCard(card: Card) {
    if (card.status === "saved" && card.saved) {
      return (
        <p role="status" className="flex items-center gap-2 text-sm text-text">
          <CheckCircle2 size={18} className="shrink-0 text-[var(--success-ink)]" aria-hidden="true" />
          {fmt(t("production.coa.saved"), card.saved)}
        </p>
      );
    }
    if (card.status === "reading") return <p className="text-sm text-muted">{t("production.coa.reading")}</p>;
    if (card.status === "failed") {
      return (
        <>
          <FormError message={t("production.coa.openFailed")} />
          <button
            type="button"
            className={BTN_GHOST}
            onClick={() => setCards((cur) => cur.filter((c) => c.id !== card.id))}
          >
            {t("production.coa.removeFile")}
          </button>
        </>
      );
    }

    const v = review(card, options, addedTypes);
    const saving = card.status === "saving";
    return (
      <fieldset disabled={saving} className="min-w-0 space-y-3">
        <p className="text-sm text-muted tabular-nums">
          {fmt(t("production.coa.total"), { bags: v.bags, kg: num(v.kg) })}
        </p>
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <label className="block min-w-0">
            <span className={LABEL_CLASS}>{t("production.newSheet.supplier")}</span>
            <select
              className={FIELD_CLASS + " cursor-pointer"}
              value={v.supplier}
              onChange={(e) => patchCard(card.id, { supplier: e.target.value })}
            >
              <option value="">{t("production.newSheet.selectPlaceholder")}</option>
              {v.supplier && !suppliers.includes(v.supplier) && <option value={v.supplier}>{v.supplier}</option>}
              {suppliers.map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
          </label>
          <label className="block min-w-0">
            <span className={LABEL_CLASS}>{t("production.coa.deliveryNo")}</span>
            <input
              className={FIELD_CLASS + " font-mono"}
              maxLength={MAX_TEXT}
              value={v.deliveryNo}
              onChange={(e) => patchCard(card.id, { deliveryNo: e.target.value })}
            />
          </label>
          <label className="block min-w-0">
            <span className={LABEL_CLASS}>{t("production.bead.poNo")}</span>
            <input
              className={FIELD_CLASS + " font-mono"}
              maxLength={MAX_TEXT}
              value={v.poNo}
              onChange={(e) => patchCard(card.id, { poNo: e.target.value })}
            />
          </label>
        </div>

        {v.included.length === 0 ? (
          <Flag>
            <p>{t("production.coa.noPages")}</p>
          </Flag>
        ) : (
          (!v.supplier || !v.deliveryNo.trim()) && (
            <Flag>
              {!v.supplier && <p>{t("production.coa.needSupplier")}</p>}
              {!v.deliveryNo.trim() && <p>{t("production.error.coaDeliveryRequired")}</p>}
            </Flag>
          )
        )}
        {v.mixed && (
          <Flag>
            <p>{t("production.coa.mixed")}</p>
          </Flag>
        )}

        <ul className="space-y-2">{card.rows.map((r) => renderRow(card, r, v))}</ul>

        {v.over && (
          <Flag>
            <p>{fmt(t("production.coa.over"), { kg: num(v.kg), max: num(MAX_DELIVERY_KG) })}</p>
            <label className="flex items-center gap-2 min-h-[44px] cursor-pointer font-semibold">
              <input
                type="checkbox"
                className="w-5 h-5 shrink-0 cursor-pointer"
                checked={card.confirmedKg === v.kg}
                onChange={(e) => patchCard(card.id, { confirmedKg: e.target.checked ? v.kg : null })}
              />
              {t("production.coa.overConfirm")}
            </label>
          </Flag>
        )}

        <FormError message={card.error} />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <p className="text-sm font-semibold text-text tabular-nums">
              {fmt(t("production.coa.total"), { bags: v.bags, kg: num(v.kg) })}
            </p>
            {v.kg > 0 && v.kg < MAX_DELIVERY_KG && (
              <p className="text-xs text-muted">{fmt(t("production.coa.partial"), { max: num(MAX_DELIVERY_KG) })}</p>
            )}
          </div>
          <button type="button" className={BTN_PRIMARY} disabled={!v.canSave || saving} onClick={() => handleSave(card)}>
            {saving ? t("production.coa.saving") : t("production.coa.save")}
          </button>
        </div>
      </fieldset>
    );
  }

  return (
    <Modal isOpen onClose={onClose} title={t("production.coa.upload")} size="xl" dismissible={!busy}>
      <p className="text-sm text-muted">{t("production.coa.hint")}</p>
      <input
        ref={fileInput}
        type="file"
        accept="application/pdf,.pdf"
        multiple
        hidden
        onChange={(e) => {
          const files = Array.from(e.target.files ?? []);
          e.target.value = ""; // lets the same file be picked again
          if (files.length) handleFiles(files);
        }}
      />
      <button
        type="button"
        onClick={() => fileInput.current?.click()}
        className={(cards.length ? BTN_GHOST : BTN_PRIMARY) + " inline-flex items-center gap-2"}
      >
        <FileUp size={16} aria-hidden="true" />
        {t(cards.length ? "production.coa.chooseMore" : "production.coa.choose")}
      </button>

      {cards.map((card) => (
        <section key={card.id} aria-label={card.file.name} className="border border-border rounded p-3 sm:p-4 space-y-3 bg-bg">
          <h3 className="text-sm font-semibold text-text break-all">{card.file.name}</h3>
          {renderCard(card)}
        </section>
      ))}

      <div className="flex justify-end pt-1">
        <button type="button" onClick={onClose} disabled={busy} className={BTN_GHOST}>
          {t("production.coa.close")}
        </button>
      </div>
    </Modal>
  );
}
