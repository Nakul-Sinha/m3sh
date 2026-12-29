import type { ServerProvider } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { dueUsageWarnings } from "./usageWarnings.logic";

const now = Date.parse("2026-12-29T12:00:00Z");

const account = (usedPercent: number, resetsAt = "2026-12-29T15:00:00Z") =>
  ({
    instanceId: "codex",
    driver: "codex",
    enabled: true,
    usageLimits: {
      checkedAt: "2026-12-29T12:00:00Z",
      windows: [{ id: "five_hour", kind: "session", label: "5h", usedPercent, resetsAt }],
    },
  }) as unknown as ServerProvider;

describe("dueUsageWarnings", () => {
  it("warns once at 20% and once at 10%, again after a reset", () => {
    let seen: ReadonlyArray<string> = [];
    const percents = (usedPercent: number, resetsAt?: string) => {
      const due = dueUsageWarnings([account(usedPercent, resetsAt)], seen, now);
      seen = due.seen;
      return due.warnings.map((warning) => warning.percent);
    };
    expect(percents(50)).toEqual([]);
    expect(percents(81)).toEqual([19]);
    expect(percents(85)).toEqual([]);
    expect(percents(91)).toEqual([9]);
    expect(percents(97)).toEqual([]);
    expect(percents(81, "2026-12-29T20:00:00Z")).toEqual([19]);
  });

  it("warns once when usage jumps past both levels", () => {
    const first = dueUsageWarnings([account(95)], [], now);
    expect(first.warnings).toHaveLength(1);
    expect(dueUsageWarnings([account(81)], first.seen, now).warnings).toEqual([]);
  });
});
