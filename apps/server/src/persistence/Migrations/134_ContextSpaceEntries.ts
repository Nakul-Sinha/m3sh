import * as Effect from "effect/Effect";
import * as SqlClient from "effect/sql/SqlClient";

export default Effect.gen(function* () {
  const sql = yield* SqlClient.SqlClient;

  yield* sql`
    CREATE TABLE IF NOT EXISTS context_space_entries (
      id TEXT PRIMARY KEY,
      project_id TEXT NOT NULL,
      kind TEXT NOT NULL,
      title TEXT NOT NULL,
      body TEXT NOT NULL,
      revision INTEGER NOT NULL,
      sequence INTEGER NOT NULL,
      removed INTEGER NOT NULL DEFAULT 0,
      author_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `;
  yield* sql`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_context_space_entries_project_sequence
    ON context_space_entries (project_id, sequence)
  `;
  // How far into its project's space each provider thread's native session has been told.
  yield* sql`
    CREATE TABLE IF NOT EXISTS context_space_deliveries (
      provider_thread_id TEXT PRIMARY KEY,
      native_thread_id TEXT,
      sequence INTEGER NOT NULL
    )
  `;
});
