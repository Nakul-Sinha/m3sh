// What the next account needs to continue a thread, taken from stored data with no model call,
// so it works when the current account has no usage left.
import type { OrchestrationV2ThreadProjection } from "@t3tools/contracts";

const REQUEST_LIMIT = 3_000;
const REPLY_LIMIT = 3_000;
const LIST_LIMIT = 20;
const COMMAND_LIMIT = 8;

const clip = (text: string, limit: number) =>
  text.length <= limit ? text : `${text.slice(0, limit)}\n[shortened]`;

const section = (title: string, body: string) => (body === "" ? [] : [`## ${title}\n${body}`]);

export function handoverBrief(projection: OrchestrationV2ThreadProjection): string {
  const items = projection.visibleTurnItems.map((entry) => entry.item);
  const requests = items.flatMap((item) => (item.type === "user_message" ? [item.text] : []));
  const reply = items.findLast((item) => item.type === "assistant_message");
  const todos = items.findLast((item) => item.type === "todo_list");
  const plan = items.findLast((item) => item.type === "proposed_plan");
  const files = [
    ...new Set(items.flatMap((item) => (item.type === "file_change" ? [item.fileName] : []))),
  ];
  const commands = items.flatMap((item) => {
    if (item.type !== "command_execution") return [];
    const failed = item.outputIndicatesFailure === true || (item.exitCode ?? 0) !== 0;
    return [`- ${clip(item.input, 200)}${failed ? " (failed)" : ""}`];
  });
  const first = requests[0];
  const latest = requests.length > 1 ? requests.at(-1) : undefined;
  const { branch, worktreePath } = projection.thread;

  return [
    "You are taking over this task from another account. Continue from where it stopped, and check the current files before relying on this summary.",
    ...section("Original request", first === undefined ? "" : clip(first, REQUEST_LIMIT)),
    ...section("Latest request", latest === undefined ? "" : clip(latest, REQUEST_LIMIT)),
    ...section(
      "Plan",
      [
        ...(todos?.steps.map((step) => `- [${step.status}] ${step.text}`) ?? []),
        ...(plan ? [clip(plan.markdown, REPLY_LIMIT)] : []),
      ].join("\n"),
    ),
    ...section("Last reply", reply ? clip(reply.text, REPLY_LIMIT) : ""),
    ...section(
      "Files changed",
      files
        .slice(-LIST_LIMIT)
        .map((file) => `- ${file}`)
        .join("\n"),
    ),
    ...section("Recent commands", commands.slice(-COMMAND_LIMIT).join("\n")),
    ...section(
      "Where",
      [branch ? `Branch: ${branch}` : "", worktreePath ? `Worktree: ${worktreePath}` : ""]
        .filter(Boolean)
        .join("\n"),
    ),
  ].join("\n\n");
}
