# Formal specs

This directory holds [Spock](https://github.com/leostera/spock) models for the stateful concurrency protocols in `openui-exact`.
Each file includes a clean model that verifies the real guards and negative-test models (`bug_*`) that remove one guard at a time to confirm each property catches the failure it is meant to prevent.

## Running the models

Run every model against its `expect` setting:

```sh
bun run specs
```

Run a single model without the cache to inspect state counts and depth:

```sh
mise exec github:leostera/spock@latest -- spock check specs/bridge_lifecycle.spock --model bridge_safe --no-cache
mise exec github:leostera/spock@latest -- spock check specs/terminal_worker.spock --model worker_safe --no-cache
```

## Models

### `specs/bridge_lifecycle.spock`

Models the per-session lifecycle of `OpenUIBridge` and `OpenUIRuntime`:

- Sources: `packages/openui-exact/src/bridge/bridge.ts` (`Session`, `freshInteractiveState`, `render`, `update`, `formPasses`, `runAct`, `view`, `act`, `forget`) and `packages/openui-exact/src/runtime/runtime.ts` (`peekErrors`, `takeErrors`, `step`, `exportState`, `adopt`).
- Clean model: `bridge_safe` (3 callers with symmetry, 4 epochs).
- When an edit becomes a standalone reply, the runtime keeps the reader's changes and clears the base ID. The model treats those values as standalone. A later switch to a different base must discard them.
- Properties checked:
  - `single_active_act`: at most one `runAct` body executes at a time in the current epoch (`s.queue`, cleared on reset).
  - `no_stale_commit`: a stale `act` (`launchEpoch < session.epoch`) never commits a state mutation or writes `actionErrors` into a newer epoch or a streaming edit.
  - `no_lost_action_errors`: an interleaved `view` or `formPasses` rerender during an active `act` never drains or loses pending runtime errors (`peekErrors` while `s.actingEpoch === s.epoch`).
  - `no_stale_base_state`: switching base or moving from a standalone render to an edit base never retains uncommitted state from the previous base (`freshInteractiveState` + `adopt`).
  - `acting_epoch_matches_active`: a superseded action finishing in the background leaves the replacement action's `s.actingEpoch` intact. The [runtime test](../packages/openui-exact/test/runtime.test.ts) checks that the replacement's error remains visible after both tools finish.
  - `epoch_monotonic`: `s.epoch` never decreases.
- Negative-test models: `bug_concurrent_act`, `bug_stale_queued_act_starts`, `bug_stale_resumed_act_commits`, `bug_view_drains_action_errors`, `bug_base_switch_retains_state`, `bug_edit_stream_keeps_epoch`, `bug_stale_cleanup_clears_active`.

### `specs/terminal_worker.spock`

Models the terminal data source `Phase` state machine paired with the Bun NDJSON worker:

- Sources: `apps/terminal/src/worker.rs` (`Phase`, `State`, `Shared`, `read_stdout`, `Worker::view`, `Worker::act`, `Worker::drop`) and `apps/terminal/worker.ts` (`play`, `run`).
- Clean model: `worker_safe` (streaming, settled, up to 3 actions, corrupt JSON, early EOF, mid-line EOF, stdin write errors, and drop shutdown).
- Properties checked:
  - `no_stale_view_in_flight` and `cache_frozen_while_in_flight`: `view` never populates `cache` with or returns a stale pre-action snapshot while `answered < sent` (covers both `cache == None` and `cache == Some(...)`).
  - `failed_is_sticky`: once `Phase::Failed(reason)` is entered, later stdout, EOF, or stdin events never overwrite the first failure reason or leave `Failed`.
  - `closing_is_sticky`: once `Drop` enters `Phase::Closing`, stdout closing or corrupting during shutdown never transitions to `Failed`.
  - `settled_cache_can_advance`: whenever `Phase::Settled { sent, answered }` has `answered == sent` and a snapshot was shown, `cache` either already matches `shown` or can advance to match `shown` in one step.
  - `answered_within_sent` and `seen_monotonic`: protocol counter bounds.
- Negative-test models: `bug_empty_cache_decodes_stale`, `bug_populated_cache_overwrites_stale`, `bug_fail_overwrites_reason`, `bug_closing_becomes_failed`, `bug_settled_cache_stall`.
