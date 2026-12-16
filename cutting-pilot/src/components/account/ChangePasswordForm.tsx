"use client";
// acct-01: Change password form — 1:1 port of account/_archived/password.html (account-pw-01).
// Same four client checks in the same order, then POST to the LEGACY /api/auth/change-password (absolute path via
// plain fetch, so basePath /v2 is not prepended). Server error strings are user-facing and shown verbatim.
import { useState, type FormEvent } from "react";
import { useLang } from "@/components/lang";

const MIN_LEN = 8; // matches MIN_PASSWORD_LENGTH in _worker.js/routes/auth.js

type FieldId = "current" | "next" | "confirm";

function goBack() {
  // Previous page if there is one, else home. No ?return= param (no open-redirect surface).
  if (window.history.length > 1) window.history.back();
  else window.location.href = "/v2/";
}

export default function ChangePasswordForm() {
  const { t } = useLang();
  const [values, setValues] = useState<Record<FieldId, string>>({ current: "", next: "", confirm: "" });
  const [shown, setShown] = useState<Record<FieldId, boolean>>({ current: false, next: false, confirm: false });
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);
  const [done, setDone] = useState(false);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    setError("");
    const { current, next, confirm } = values;

    if (!current || !next || !confirm) return setError(t("account.passwordFillAll"));
    if (next.length < MIN_LEN) return setError(t("account.passwordMinLength"));
    if (next !== confirm) return setError(t("account.passwordsDontMatch"));
    if (next === current) return setError(t("account.passwordSameAsCurrent"));

    setSaving(true);
    try {
      const res = await fetch("/api/auth/change-password", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ current_password: current, new_password: next }),
      });
      const body = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string };
      if (!res.ok || !body.ok) {
        // Server error strings are already user-facing — show verbatim.
        setError(body.error || `Request failed (${res.status}).`);
        return;
      }
      setDone(true);
    } catch {
      setError("Network error — could not reach the server.");
    } finally {
      setSaving(false);
    }
  }

  const fields: Array<{ id: FieldId; label: string; autoComplete: string }> = [
    { id: "current", label: t("account.currentPassword"), autoComplete: "current-password" },
    { id: "next", label: t("account.newPassword"), autoComplete: "new-password" },
    { id: "confirm", label: t("account.confirmNewPassword"), autoComplete: "new-password" },
  ];

  const primaryBtn =
    "w-full min-h-[44px] rounded-lg border-none bg-[var(--primary-bg)] text-white text-[15px] font-bold cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)]";
  const secondaryBtn =
    "w-full min-h-[44px] mt-2.5 rounded-lg border border-[var(--line)] bg-transparent text-text text-sm font-semibold cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--brand)]";

  return (
    <main className="flex-1 flex items-start sm:items-center justify-center px-4 py-6">
      <div className="w-full max-w-[400px] rounded-2xl border border-[var(--line)] bg-[var(--card-bg)] shadow-[var(--shadow-md)] px-7 py-8">
        <h1 className="text-xl font-bold mb-5">{t("account.changePassword")}</h1>

        {error && (
          <div
            role="alert"
            className="text-[13px] font-semibold px-3 py-2.5 rounded-lg mb-3.5 bg-[var(--danger-bg)] text-[var(--danger-text)]"
          >
            {error}
          </div>
        )}

        {!done ? (
          <form onSubmit={onSubmit} noValidate>
            {fields.map((f) => (
              <div key={f.id}>
                <div className="mb-3.5">
                  <label htmlFor={`pw-${f.id}`} className="block text-[13px] font-semibold text-muted mb-1.5">
                    {f.label}
                  </label>
                  <div className="flex gap-2">
                    <input
                      id={`pw-${f.id}`}
                      type={shown[f.id] ? "text" : "password"}
                      autoComplete={f.autoComplete}
                      minLength={f.id === "current" ? undefined : MIN_LEN}
                      required
                      value={values[f.id]}
                      onChange={(e) => setValues((v) => ({ ...v, [f.id]: e.target.value }))}
                      className="flex-1 min-w-0 min-h-[44px] px-3 py-2.5 text-[15px] rounded-lg border border-[var(--input-border)] bg-[var(--input-bg)] text-text focus-visible:outline focus-visible:outline-2 focus-visible:outline-[var(--brand)] focus-visible:outline-offset-1"
                    />
                    <button
                      type="button"
                      onClick={() => setShown((s) => ({ ...s, [f.id]: !s[f.id] }))}
                      className="min-h-[44px] min-w-[64px] rounded-lg border border-[var(--line)] bg-[var(--surface)] text-muted text-xs font-semibold cursor-pointer"
                    >
                      {shown[f.id] ? t("account.hide") : t("account.show")}
                    </button>
                  </div>
                </div>
                {f.id === "next" && <p className="text-xs text-muted -mt-1.5 mb-3.5">{t("account.passwordMinLength")}</p>}
              </div>
            ))}
            <button type="submit" disabled={saving} className={primaryBtn}>
              {saving ? t("account.passwordSaving") : t("account.changePassword")}
            </button>
            <button type="button" onClick={goBack} className={secondaryBtn}>
              {t("account.back")}
            </button>
          </form>
        ) : (
          <div role="status">
            <p className="text-[15px] mb-1.5">{t("account.passwordChanged")}</p>
            <p className="text-[13px] text-muted mb-4">{t("account.passwordChangedOtherDevices")}</p>
            <button type="button" onClick={goBack} className={primaryBtn}>
              {t("account.back")}
            </button>
          </div>
        )}
      </div>
    </main>
  );
}
