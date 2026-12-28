import type { OrchestrationV2ThreadShell, ServerProvider } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { planAutoHandovers } from "./planAutoHandovers.ts";

const now = Date.parse("2026-12-28T12:00:00Z");

const account = (instanceId: string, usedPercent: number | null) =>
  ({
    instanceId,
    driver: "codex",
    enabled: true,
    installed: true,
    auth: { status: "authenticated" },
    models: [{ slug: "model-a", isDefault: true }],
    ...(usedPercent === null
      ? {}
      : {
          usageLimits: {
            windows: [
              {
                id: "five_hour",
                kind: "session",
                label: "5h",
                usedPercent,
                resetsAt: "2026-12-28T15:00:00Z",
              },
            ],
            checkedAt: "2026-12-28T12:00:00Z",
          },
        }),
  }) as unknown as ServerProvider;

const thread = (overrides: object = {}) =>
  ({
    id: "thread-a",
    modelSelection: { instanceId: "dry", model: "model-a" },
    activeRunId: "run-1",
    pendingRuntimeRequest: null,
    lineage: {},
    archivedAt: null,
    deletedAt: null,
    ...overrides,
  }) as unknown as OrchestrationV2ThreadShell;

const plan = (
  providers: ReadonlyArray<ServerProvider>,
  threads = [thread()],
  moved: ReadonlyArray<number> = [],
) =>
  planAutoHandovers({
    providers,
    threads,
    defaults: {},
    moved: new Map([["thread-a", moved]]),
    now,
  }).map((move) => move.modelSelection.instanceId);

describe("planAutoHandovers", () => {
  const dry = account("dry", 96);

  it("moves a running thread to the account with the most left", () => {
    expect(plan([dry, account("half", 50), account("fresh", 10)])).toEqual(["fresh"]);
  });

  it("waits while the account still has more than 5% left", () => {
    expect(plan([account("dry", 90), account("fresh", 10)])).toEqual([]);
  });

  it("never picks a nearly empty or unreadable account", () => {
    expect(plan([dry, account("low", 85), account("unknown", null)])).toEqual([]);
  });

  it("leaves idle, blocked and recently moved threads alone", () => {
    const providers = [dry, account("fresh", 10)];
    expect(plan(providers, [thread({ activeRunId: null })])).toEqual([]);
    expect(plan(providers, [thread({ pendingRuntimeRequest: {} })])).toEqual([]);
    expect(plan(providers, [thread()], [now - 60_000])).toEqual([]);
    const thrice = [40, 30, 20].map((minutes) => now - minutes * 60_000);
    expect(plan(providers, [thread()], thrice)).toEqual([]);
  });
});
