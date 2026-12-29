import {
  OrchestratorMcpFailure,
  ProviderInstanceId,
  TrimmedNonEmptyString,
} from "@t3tools/contracts";
import * as Schema from "effect/Schema";
import { McpSchema, Tool, Toolkit } from "effect/ai";

import * as AccountHandover from "../../../handover/AccountHandover.ts";
import * as ThreadManagementService from "../../../orchestration-v2/ThreadManagementService.ts";
import * as ProviderRegistry from "../../../provider/ProviderRegistry.ts";
import * as ServerSettings from "../../../serverSettings.ts";
import * as McpInvocationContext from "../../McpInvocationContext.ts";

const HandoverTool = Tool.make("t3_handover", {
  description:
    "Move this thread to another of the user's accounts, only when the user asks. No arguments lists the accounts with usage left. With `to` and `brief`, that account continues after your turn ends, so finish your reply and stop. The brief says what was asked, what is done, what is left and what to watch out for.",
  parameters: Schema.Struct({
    to: Schema.optionalKey(ProviderInstanceId),
    brief: Schema.optionalKey(TrimmedNonEmptyString),
  }),
  success: Schema.Struct({
    accounts: Schema.Array(
      Schema.Struct({
        id: ProviderInstanceId,
        name: Schema.String,
        model: Schema.String,
        percentLeft: Schema.NullOr(Schema.Number),
      }),
    ),
    handedOverTo: Schema.optionalKey(ProviderInstanceId),
  }),
  failure: OrchestratorMcpFailure,
  failureMode: "return",
  dependencies: [
    McpInvocationContext.McpInvocationContext,
    ThreadManagementService.ThreadManagementService,
    ProviderRegistry.ProviderRegistry,
    ServerSettings.ServerSettingsService,
    AccountHandover.AccountHandover,
  ],
})
  .annotate(Tool.Readonly, false)
  .annotate(Tool.Destructive, false)
  .annotate(McpSchema.EnabledWhen, McpInvocationContext.hiddenFromOutsideClients);

export const HandoverToolkit = Toolkit.make(HandoverTool);
