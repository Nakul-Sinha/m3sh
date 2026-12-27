import type { ProviderInstanceId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";

/** The primary environment's account the sidebar thread list is narrowed to, if any. */
export const sidebarAccountFilterAtom = Atom.make<ProviderInstanceId | null>(null).pipe(
  Atom.keepAlive,
  Atom.withLabel("web-sidebar-account-filter"),
);
