import { type ServerProvider } from "@t3tools/contracts";
import { describe, expect, it } from "vite-plus/test";

import { type FakeUsage, withFakeUsage } from "./fakeUsage.ts";

const provider = (instanceId: string) => ({ instanceId }) as unknown as ServerProvider;

const fake: FakeUsage = {
  checkedAt: "2026-12-27T00:00:00.000Z",
  windows: {
    claudeAgent: [{ id: "five_hour", kind: "session", label: "5-hour", usedPercent: 95 }],
  },
} as FakeUsage;

describe("withFakeUsage", () => {
  it("replaces the limits of a listed instance only", () => {
    expect(withFakeUsage(provider("claudeAgent"), fake).usageLimits).toEqual({
      checkedAt: fake.checkedAt,
      windows: fake.windows.claudeAgent,
    });
    expect(withFakeUsage(provider("codex"), fake).usageLimits).toBeUndefined();
    expect(withFakeUsage(provider("claudeAgent"), null).usageLimits).toBeUndefined();
  });
});
