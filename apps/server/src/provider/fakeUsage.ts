// Development aid: M3SH_FAKE_USAGE_FILE names a JSON file that replaces the usage limits of the
// instances it lists, so low-quota behavior can be exercised without spending a real quota.
import { type ServerProvider, ServerProviderUsageWindow } from "@t3tools/contracts";
import * as Config from "effect/Config";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";

export const fakeUsageFileConfig = Config.String("M3SH_FAKE_USAGE_FILE").pipe(
  Config.withDefault(""),
);

const FakeUsageFile = Schema.fromJsonString(
  Schema.Record(Schema.String, Schema.Array(ServerProviderUsageWindow)),
);
const decodeFakeUsageFile = Schema.decodeUnknownEffect(FakeUsageFile);

export interface FakeUsage {
  readonly checkedAt: string;
  readonly windows: typeof FakeUsageFile.Type;
}

export function withFakeUsage(provider: ServerProvider, fake: FakeUsage | null): ServerProvider {
  if (fake === null || !Object.hasOwn(fake.windows, provider.instanceId)) return provider;
  return {
    ...provider,
    usageLimits: { checkedAt: fake.checkedAt, windows: fake.windows[provider.instanceId]! },
  };
}

/** Null when unset; a file that cannot be read or decoded is logged and ignored. */
export const readFakeUsage = Effect.fn("readFakeUsage")(function* (path: string) {
  if (path === "") return null;
  const fileSystem = yield* FileSystem.FileSystem;
  return yield* Effect.gen(function* () {
    const windows = yield* decodeFakeUsageFile(yield* fileSystem.readFileString(path));
    const { mtime } = yield* fileSystem.stat(path);
    // The file's own time keeps an unchanged file from looking like a new reading.
    const checkedAt = DateTime.formatIso(
      DateTime.makeUnsafe(
        Option.match(mtime, { onNone: () => 0, onSome: (time) => time.getTime() }),
      ),
    );
    return { checkedAt, windows } satisfies FakeUsage;
  }).pipe(
    Effect.catch((cause) =>
      Effect.logWarning("Could not read the fake usage file.", { path, cause }).pipe(
        Effect.as(null),
      ),
    ),
  );
});
