import * as NodeServices from "@effect/platform-node/NodeServices";
import { assert, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";

import { readCodexModelWindows } from "./codexModelWindows.ts";

it.layer(NodeServices.layer)("readCodexModelWindows", (it) => {
  it.effect("reads usable windows and ignores a missing or unexpected cache", () =>
    Effect.gen(function* () {
      const fileSystem = yield* FileSystem.FileSystem;
      const path = yield* Path.Path;
      const cache = path.join(yield* fileSystem.makeTempDirectoryScoped(), "models_cache.json");
      assert.equal((yield* readCodexModelWindows(fileSystem, cache)).size, 0);
      yield* fileSystem.writeFileString(cache, `{"models":{}}`);
      assert.equal((yield* readCodexModelWindows(fileSystem, cache)).size, 0);
      yield* fileSystem.writeFileString(
        cache,
        `{"models":[{"slug":"a","context_window":272000,"effective_context_window_percent":95},{"slug":"b"}]}`,
      );
      assert.deepEqual([...(yield* readCodexModelWindows(fileSystem, cache))], [["a", 258400]]);
    }),
  );
});
