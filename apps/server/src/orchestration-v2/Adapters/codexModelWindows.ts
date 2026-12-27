// Codex's app-server lists models without their context windows; the CLI caches them in its home.
import * as Effect from "effect/Effect";
import type * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";

const ModelsCache = Schema.fromJsonString(
  Schema.Struct({
    models: Schema.Array(
      Schema.Struct({
        slug: Schema.String,
        context_window: Schema.optional(Schema.NullOr(Schema.Number)),
        effective_context_window_percent: Schema.optional(Schema.NullOr(Schema.Number)),
      }),
    ),
  }),
);
const decodeModelsCache = Schema.decodeUnknownEffect(ModelsCache);

/** Usable window by model slug; empty when the cache is missing or its shape has changed. */
export const readCodexModelWindows = (fileSystem: FileSystem.FileSystem, cachePath: string) =>
  fileSystem.readFileString(cachePath).pipe(
    Effect.flatMap(decodeModelsCache),
    Effect.map(
      ({ models }) =>
        new Map(
          models.flatMap((model) =>
            model.context_window
              ? [
                  [
                    model.slug,
                    Math.floor(
                      (model.context_window * (model.effective_context_window_percent ?? 100)) /
                        100,
                    ),
                  ] as const,
                ]
              : [],
          ),
        ),
    ),
    Effect.orElseSucceed(() => new Map<string, number>()),
  );
