"use client";
// The expansion half of the recipe form (rec-02): targets plus the machine's Home, Time, Process and
// Weighing pages. RecipeModal owns the state and the submit. Every control carries data-path = its
// recipe field path, which is how RecipeModal focuses the field an error names.
import type { ReactNode } from "react";
import { useLang } from "@/components/lang";
import { HEATING_CONTROL, HOME_KEYS, SEND, TIME_KEYS } from "@/lib/productionExpansionRecipe";
import { EXHAUST_ORDER, recipeFieldLabel } from "./ExpansionRecipeDetail";
import type { RecipeForm } from "./expansionRecipeForm";
import { FIELD_CLASS, LABEL_CLASS } from "./ui";

interface Props {
  form: RecipeForm;
  set: (key: string, value: string) => void;
  badPath: string | null;
  /** Supplier / type / density inputs; only while creating (the key can't change later). */
  keyFields: ReactNode;
}

const NUM_CLASS = FIELD_CLASS + " font-mono tabular-nums min-w-0 aria-[invalid=true]:border-[var(--danger-bg)]";
const GRID_4 = "grid grid-cols-2 md:grid-cols-4 gap-x-3 gap-y-2";
const OPTION =
  "min-h-[44px] px-3 inline-flex items-center gap-2 rounded border text-sm text-text cursor-pointer focus-within:ring-2 focus-within:ring-[var(--accent)]";

export default function ExpansionRecipeFields({ form: f, set, badPath, keyFields }: Props) {
  const { t } = useLang();
  const label = (path: string) => recipeFieldLabel(t, path);

  // Plain functions, not components: a component defined here would remount on every keystroke.
  const numberInput = (key: string, path: string, ariaLabel?: string) => (
    <input
      id={`recipe-${key}`}
      data-path={key}
      type="number"
      min={0}
      step="any"
      inputMode="decimal"
      aria-label={ariaLabel}
      aria-invalid={badPath === path}
      className={NUM_CLASS}
      value={f[key] ?? ""}
      onChange={(e) => set(key, e.target.value)}
    />
  );

  const single = (path: string, unit: string, hint?: ReactNode) => (
    <div className="min-w-0">
      <label htmlFor={`recipe-${path}`} className={LABEL_CLASS}>
        {label(path)} ({unit})
      </label>
      {numberInput(path, path)}
      {hint}
    </div>
  );

  const timer = (path: string) => {
    const range = !!f[`${path}.range`];
    return (
      <div key={path} className="min-w-0 flex flex-col justify-end">
        <label htmlFor={`recipe-${path}`} className={LABEL_CLASS}>
          {label(path)}
        </label>
        <div className="flex items-center gap-1">
          {numberInput(path, path)}
          {range && (
            <>
              <span aria-hidden="true" className="text-muted">
                –
              </span>
              {numberInput(`${path}.to`, path, `${label(path)} — ${t("production.recipe.to")}`)}
            </>
          )}
        </div>
        <button
          type="button"
          aria-pressed={range}
          aria-label={`${t("production.recipe.range")}: ${label(path)}`}
          onClick={() => set(`${path}.range`, range ? "" : "1")}
          className={[
            "self-start min-h-[44px] min-w-[44px] text-left text-xs underline underline-offset-2 cursor-pointer rounded",
            "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]",
            range ? "text-text font-semibold" : "text-muted",
          ].join(" ")}
        >
          {t("production.recipe.range")}
        </button>
      </div>
    );
  };

  const option = (path: string, value: string, type: "radio" | "checkbox", checked: boolean, onChange: (on: boolean) => void) => (
    <label
      key={value}
      className={[OPTION, checked ? "border-[var(--brand)] bg-[var(--ghost-bg)] font-semibold" : "border-border bg-bg"].join(" ")}
    >
      <input
        type={type}
        name={path}
        data-path={path}
        className="w-4 h-4 accent-[var(--brand)] cursor-pointer focus:outline-none"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      {t(`production.recipe.opt.${value}`)}
    </label>
  );

  const options = (path: string, children: ReactNode) => (
    <fieldset className="min-w-0">
      <legend className={LABEL_CLASS}>{label(path)}</legend>
      <div className="flex flex-wrap gap-2">{children}</div>
    </fieldset>
  );
  const radios = (path: string, values: readonly string[]) =>
    options(path, values.map((v) => option(path, v, "radio", f[path] === v, () => set(path, v))));

  const section = (page: string, children: ReactNode, suffix = "") => (
    <section className="space-y-2 border-t border-border pt-3">
      <h3 className="text-sm font-semibold text-text">
        {t(`production.recipe.page.${page}`)}
        {suffix}
      </h3>
      {children}
    </section>
  );

  return (
    <>
      {section(
        "bead",
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {keyFields}
          {single("pentane_pct", "%")}
          <div className="min-w-0">
            <label htmlFor="recipe-bead_size" className={LABEL_CLASS}>
              {label("bead_size")}
            </label>
            <input
              id="recipe-bead_size"
              data-path="bead_size"
              maxLength={40}
              className={FIELD_CLASS}
              value={f.bead_size ?? ""}
              onChange={(e) => set("bead_size", e.target.value)}
            />
          </div>
        </div>
      )}
      {section(
        "targets",
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {single(
            "target_g",
            "g",
            <span className="mt-1 block text-xs text-muted">
              {t("production.recipe.targetHint")}
              {!(f.target_g ?? "").trim() && <span className="block">{t("production.recipe.targetBlankHint")}</span>}
            </span>
          )}
          <div className="min-w-0">
            <label htmlFor="recipe-pressure_mpa" className={LABEL_CLASS}>
              {label("pressure_mpa")} (MPa)
            </label>
            <div className="flex items-center gap-1">
              {numberInput("pressure_mpa", "pressure_mpa")}
              <span aria-hidden="true" className="text-muted">
                –
              </span>
              {numberInput("pressure_mpa.to", "pressure_mpa", `${label("pressure_mpa")} — ${t("production.recipe.to")}`)}
            </div>
          </div>
          {single("aging_min_h.rc", "h")}
          {single("aging_min_h.v", "h")}
        </div>
      )}
      {section("home", <div className={GRID_4}>{HOME_KEYS.map((k) => timer(`home.${k}`))}</div>, " (s)")}
      {section("time", <div className={GRID_4}>{TIME_KEYS.map((k) => timer(`time.${k}`))}</div>, " (s)")}
      {section(
        "process",
        <div className="space-y-3">
          {radios("process.send", SEND)}
          {options(
            "process.exhaust",
            EXHAUST_ORDER.map((v) =>
              option("process.exhaust", v, "checkbox", !!f[`process.exhaust.${v}`], (on) =>
                set(`process.exhaust.${v}`, on ? "1" : "")
              )
            )
          )}
          {radios("process.heating_control", HEATING_CONTROL)}
        </div>
      )}
      {section(
        "weighing",
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          {single("weighing.ingredients_kg", "kg")}
          {single("weighing.batch_kg", "kg")}
          {single("weighing.gap_kg", "kg")}
        </div>
      )}
    </>
  );
}
