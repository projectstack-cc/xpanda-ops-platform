"use client";
// mold-01: usable / not usable for a transition block saved as "Decide later". Sends only the
// decision and the note, which the API also accepts on a closed sheet.
import { useEffect, useState } from "react";
import Modal from "@/components/Modal";
import { useLang } from "@/components/lang";
import { FormActions } from "./ui";
import { TransitionNote, UsablePicker, type UsableChoice } from "./TransitionFields";

interface Props {
  block: { id: string; block_no: string | null; transition_note: string | null } | null;
  acting: boolean;
  onClose: () => void;
  onSave: (usable: UsableChoice, note: string) => void;
}

export default function TransitionDecideModal({ block, acting, onClose, onSave }: Props) {
  const { t } = useLang();
  const [usable, setUsable] = useState<UsableChoice>("");
  const [note, setNote] = useState("");

  useEffect(() => {
    setUsable("");
    setNote(block?.transition_note ?? "");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [block?.id]);

  return (
    <Modal
      isOpen={block !== null}
      onClose={onClose}
      title={`${t("production.transition.toggle")} ${block?.block_no ?? ""}`}
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (usable !== "") onSave(usable, note);
        }}
      >
        <UsablePicker value={usable} onChange={setUsable} allowLater={false} />
        <TransitionNote value={note} onChange={setNote} />
        <FormActions
          onCancel={onClose}
          acting={acting}
          disabled={usable === ""}
          submitKey="production.edit.save"
          actingKey="production.edit.saving"
        />
      </form>
    </Modal>
  );
}
