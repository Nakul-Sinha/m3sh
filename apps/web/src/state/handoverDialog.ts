import { Atom } from "effect/reactivity";

/** The scoped key of the thread whose hand over dialog is open, if any. */
export const handoverDialogThreadAtom = Atom.make<string | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("web-handover-dialog-thread"),
);
