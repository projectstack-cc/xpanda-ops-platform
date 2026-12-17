"use client";
// Recipe panel on an open expansion sheet (rec-02). Settings come from the snapshot taken when the
// sheet was started, never the live recipe. Density and target g are the sheet's own, so a target
// the operator typed over is the one shown (with the recipe's beside it).
import { useEffect, useState } from "react";
import { ChevronDown, ChevronRight } from "lucide-react";
import Modal from "@/components/Modal";
import { useLang } from "@/components/lang";
import { formatSetting, type ExpansionRecipe } from "@/lib/productionExpansionRecipe";
import ExpansionRecipeDetail, {
  RecipeFacts, exhaustText, pressureText, recipeFieldLabel, withUnit,
} from "./ExpansionRecipeDetail";
import { BTN_GHOST } from "./ui";

const STORAGE_KEY = "xpanda_production_recipe_panel_v1";

interface Props {
  recipe: ExpansionRecipe;
  version: number | null;
  density: number | null;
  targetG: number | null;
}

export default function ExpansionSheetPanel({ recipe, version, density, targetG }: Props) {
  const { t } = useLang();
  const [open, setOpen] = useState(true);
  const [fullOpen, setFullOpen] = useState(false);

  useEffect(() => {
    try {
      if (window.localStorage.getItem(STORAGE_KEY) === "closed") setOpen(false);
    } catch {
      // storage blocked — stay open
    }
  }, []);

  function toggle() {
    const next = !open;
    setOpen(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next ? "open" : "closed");
    } catch {
      // storage blocked — the choice lasts until reload
    }
  }

  const label = (path: string) => recipeFieldLabel(t, path);
  const title = `${t("production.recipe.recipeV")}${version ?? "—"}`;
  const Chevron = open ? ChevronDown : ChevronRight;

  return (
    <section className="border border-border rounded px-4 py-2 space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <button
          type="button"
          aria-expanded={open}
          onClick={toggle}
          className="min-h-[44px] inline-flex items-center gap-1.5 rounded text-sm font-semibold text-text cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
        >
          <Chevron size={16} aria-hidden="true" />
          {title}
        </button>
        <button type="button" className={BTN_GHOST} onClick={() => setFullOpen(true)}>
          {t("production.recipe.fullRecipe")}
        </button>
      </div>
      {open && (
        <div className="pb-2">
          <RecipeFacts
            items={[
              { label: t("production.recipe.density"), value: withUnit(density, t("production.unit.pcf")) },
              {
                label: t("production.recipe.targetG"),
                value: (
                  <>
                    {withUnit(targetG, "g")}
                    {targetG !== recipe.target_g && (
                      <span className="block text-xs font-normal text-muted">
                        {t("production.recipe.deviationLabel")} {withUnit(recipe.target_g, "g")}
                      </span>
                    )}
                  </>
                ),
              },
              { label: label("time.heating"), value: `${formatSetting(recipe.time.heating)} s` },
              { label: label("weighing.batch_kg"), value: withUnit(recipe.weighing.batch_kg, "kg") },
              { label: label("pressure_mpa"), value: pressureText(recipe) },
              { label: label("process.exhaust"), value: exhaustText(t, recipe) },
            ]}
          />
        </div>
      )}
      <Modal isOpen={fullOpen} onClose={() => setFullOpen(false)} title={title} size="xl">
        <ExpansionRecipeDetail recipe={recipe} />
      </Modal>
    </section>
  );
}
