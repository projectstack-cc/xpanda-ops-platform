"use client";
// Read-only views of a full expansion recipe (rec-02), grouped like the machine's own screens so an
// operator can match the app to it. The Home and Time pages are always shown apart, even when they
// disagree. RecipeFacts is the short "label: value" list shared by the new-sheet blurb and the
// panel on an open sheet.
import type { ReactNode } from "react";
import { useLang } from "@/components/lang";
import {
  HOME_KEYS, TIME_KEYS, formatSetting,
  type ExpansionRecipe, type HomeKey, type TimeKey,
} from "@/lib/productionExpansionRecipe";

// Machine order; the stored order differs.
export const EXHAUST_ORDER = ["aux1", "aux2", "main"] as const;

const TIME_COUNTERPART: Partial<Record<HomeKey, TimeKey>> = {
  tube_feeding: "feed_cylinder",
  dosing: "dosing",
  heating: "heating",
  packing: "dwell",
  decompression: "decompression",
  open: "closing_delay",
};

type T = (key: string) => string;

export const recipeFieldLabel = (t: T, path: string) => t(`production.recipe.f.${path}`);

// Home and Time share names, so a message about one field names its page too.
export function recipeFieldFullLabel(t: T, path: string): string {
  const page = path.split(".")[0];
  const label = recipeFieldLabel(t, path);
  return page === "home" || page === "time" ? `${t(`production.recipe.page.${page}`)} · ${label}` : label;
}

export const pressureText = (r: ExpansionRecipe) =>
  r.pressure_mpa ? `${r.pressure_mpa.from}–${r.pressure_mpa.to} MPa` : "—";

export const exhaustText = (t: T, r: ExpansionRecipe) =>
  EXHAUST_ORDER.filter((e) => r.process.exhaust.includes(e)).map((e) => t(`production.recipe.opt.${e}`)).join(" + ");

export const withUnit = (v: number | null, unit: string) => (v === null ? "—" : `${v} ${unit}`);

export function RecipeFacts({ items }: { items: { label: string; value: ReactNode }[] }) {
  return (
    <dl className="grid grid-cols-2 md:grid-cols-4 gap-x-4 gap-y-2">
      {items.map((i) => (
        <div key={i.label} className="min-w-0">
          <dt className="text-xs text-muted">{i.label}</dt>
          <dd className="font-mono tabular-nums text-sm font-semibold text-text">{i.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-2 border-t border-border pt-3">
      <h3 className="text-sm font-semibold text-text">{title}</h3>
      {children}
    </section>
  );
}

export default function ExpansionRecipeDetail({ recipe: r }: { recipe: ExpansionRecipe }) {
  const { t } = useLang();
  const label = (path: string) => recipeFieldLabel(t, path);

  function homeValue(k: HomeKey): ReactNode {
    const other = TIME_COUNTERPART[k];
    const home = r.home[k];
    const time = other ? r.time[other] : null;
    const differs = home !== null && time !== null && formatSetting(home) !== formatSetting(time);
    return (
      <>
        {formatSetting(home)}
        {differs && (
          <span className="ml-1.5 px-1.5 rounded border border-border font-sans text-xs font-normal text-muted">
            {t("production.recipe.differs")}
          </span>
        )}
      </>
    );
  }

  return (
    <div className="space-y-3">
      <Section title={t("production.recipe.page.targets")}>
        <RecipeFacts
          items={[
            { label: label("target_g"), value: withUnit(r.target_g, "g") },
            { label: label("pressure_mpa"), value: pressureText(r) },
            { label: label("aging_min_h.rc"), value: withUnit(r.aging_min_h.rc, "h") },
            { label: label("aging_min_h.v"), value: withUnit(r.aging_min_h.v, "h") },
            { label: label("pentane_pct"), value: r.pentane_pct === null ? "—" : `${r.pentane_pct}%` },
            { label: label("bead_size"), value: r.bead_size ?? "—" },
          ]}
        />
      </Section>
      <Section title={`${t("production.recipe.page.home")} (s)`}>
        <RecipeFacts items={HOME_KEYS.map((k) => ({ label: label(`home.${k}`), value: homeValue(k) }))} />
      </Section>
      <Section title={`${t("production.recipe.page.time")} (s)`}>
        <RecipeFacts items={TIME_KEYS.map((k) => ({ label: label(`time.${k}`), value: formatSetting(r.time[k]) }))} />
      </Section>
      <Section title={t("production.recipe.page.process")}>
        <RecipeFacts
          items={[
            { label: label("process.send"), value: t(`production.recipe.opt.${r.process.send}`) },
            { label: label("process.exhaust"), value: exhaustText(t, r) },
            { label: label("process.heating_control"), value: t(`production.recipe.opt.${r.process.heating_control}`) },
          ]}
        />
      </Section>
      <Section title={t("production.recipe.page.weighing")}>
        <RecipeFacts
          items={[
            { label: label("weighing.ingredients_kg"), value: withUnit(r.weighing.ingredients_kg, "kg") },
            { label: label("weighing.batch_kg"), value: withUnit(r.weighing.batch_kg, "kg") },
            { label: label("weighing.gap_kg"), value: withUnit(r.weighing.gap_kg, "kg") },
          ]}
        />
      </Section>
    </div>
  );
}
