import {
  type ContextSpaceEntry,
  type ContextSpaceError,
  OrchestratorMcpFailure,
} from "@t3tools/contracts";
import * as Effect from "effect/Effect";

import * as ContextSpace from "../../../contextSpace/ContextSpace.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";
import * as McpToolAccess from "../../McpToolAccess.ts";
import { unavailable } from "../../threadAccess.ts";
import { ContextSpaceToolkit } from "./tools.ts";

const invalid = (message: string) =>
  new OrchestratorMcpFailure({ code: "invalid_request", message });

const failure = (error: ContextSpaceError) =>
  error.reason === "storage" ? unavailable() : invalid(error.message);

const summary = ({ id, kind, title, revision, removed }: ContextSpaceEntry) => ({
  id,
  kind,
  title,
  revision,
  removed,
});

const callerProject = Effect.gen(function* () {
  const { thread } = yield* McpInvocationContext.McpInvocationContext;
  if (thread === undefined) return yield* invalid("Only a thread has a project context space.");
  const threads = yield* ThreadManagementService.ThreadManagementService;
  const shell = yield* threads.getThreadShell(thread.threadId).pipe(Effect.mapError(unavailable));
  if (shell === null) return yield* unavailable();
  return { thread, projectId: shell.projectId };
});

const handlers = {
  t3_space_read: McpToolAccess.reads(({ id, search }) =>
    Effect.gen(function* () {
      const { projectId } = yield* callerProject;
      const space = yield* ContextSpace.ContextSpace;
      if (id !== undefined) {
        const entry = yield* space.get(projectId, id).pipe(Effect.mapError(failure));
        return { entries: [], entry };
      }
      const needle = search?.toLowerCase();
      const entries = yield* space.list(projectId).pipe(Effect.mapError(failure));
      return {
        entries: entries
          .filter((entry) =>
            needle === undefined
              ? !entry.removed
              : `${entry.title}\n${entry.body}`.toLowerCase().includes(needle),
          )
          .map(summary),
      };
    }),
  ),
  t3_space_write: McpToolAccess.writes(({ id, expectedRevision, kind, title, body, removed }) =>
    Effect.gen(function* () {
      const { thread, projectId } = yield* callerProject;
      const space = yield* ContextSpace.ContextSpace;
      const author = {
        type: "agent",
        threadId: thread.threadId,
        providerInstanceId: thread.providerInstanceId,
      } as const;
      return summary(
        yield* space
          .write(
            {
              projectId,
              ...(id === undefined ? {} : { id }),
              ...(expectedRevision === undefined ? {} : { expectedRevision }),
              ...(kind === undefined ? {} : { kind }),
              ...(title === undefined ? {} : { title }),
              ...(body === undefined ? {} : { body }),
              ...(removed === undefined ? {} : { removed }),
            },
            author,
          )
          .pipe(Effect.mapError(failure)),
      );
    }),
  ),
} satisfies McpToolAccess.Handlers<typeof ContextSpaceToolkit.tools>;

export const layer = McpToolAccess.toLayer(ContextSpaceToolkit, handlers);
