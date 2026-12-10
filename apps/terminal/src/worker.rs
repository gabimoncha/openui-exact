//! The data source: a Bun worker (`../worker.ts`) that plays a recording
//! through the openui-exact bridge and talks newline-delimited JSON.
//!
//! - `openuiView(name, speed)` → `OpenUIView`, watching the topic "ui". The
//!   first read starts the worker; a reader thread keeps the last line it
//!   wrote and announces the topic, and the runner reads again. The JSON is
//!   decoded on the runner's thread, by the shape the plan declares.
//! - `openuiAct(id, kind, value)` → `OpenUIAck`: the action goes to the
//!   worker's stdin; the worker answers each with exactly one view.
//!
//! Once the stream ended, a view shows only when the worker has answered
//! every action sent: a view from before a keystroke would otherwise replace
//! the text a field holds, since a field shows the bridge's value.
//!
//! Until the first line, the view is an empty one that is `streaming`, so a
//! `--print` waits. When the worker cannot start, stops, or takes no more
//! actions, the view stops streaming and holds one error that says why, and
//! [`FAILED`] makes the binary exit non-zero.

use exact_js_value::{from_json, from_json_text, project_json_text, Shape};
use exact_plan::{Plan, Value};
use exact_runner::{Answer, Changed, DataError, DataSource, Store};
use serde_json::{json, Value as Json};
use std::io::{BufRead, BufReader, Read, Write};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};
use std::thread::JoinHandle;

const TOPIC: &str = "ui";
const JSON_SNIPPET_CHARS: usize = 120;

/// Why the worker failed, once it did: `main` exits non-zero with it.
pub static FAILED: OnceLock<String> = OnceLock::new();

#[derive(Debug, Clone, PartialEq, Eq)]
enum Phase {
    /// Streaming views from the recording; counts any actions queued before settle.
    Streaming { sent: u64 },
    /// The recording ended; `answered` tracks action replies received since settle.
    Settled { sent: u64, answered: u64 },
    /// The worker failed with the first recorded reason.
    Failed(String),
    /// The source is being dropped: the worker's exit is no failure.
    Closing,
}

impl Default for Phase {
    fn default() -> Self {
        Self::Streaming { sent: 0 }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum ActionKind {
    Press,
    Edit,
}

impl ActionKind {
    fn parse(kind: &str) -> Result<Self, String> {
        match kind {
            "press" => Ok(Self::Press),
            "edit" => Ok(Self::Edit),
            other => Err(format!("unknown action kind {other:?}")),
        }
    }

    fn as_str(self) -> &'static str {
        match self {
            Self::Press => "press",
            Self::Edit => "edit",
        }
    }
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct WorkerAction<'a> {
    id: &'a str,
    kind: ActionKind,
    value: &'a str,
}

impl WorkerAction<'_> {
    fn to_json(self) -> Json {
        json!({
            "id": self.id,
            "kind": self.kind.as_str(),
            "value": self.value,
        })
    }
}

/// Minimal header projected from each stdout line without building a JSON DOM.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
struct ViewHeader {
    streaming: bool,
}

impl ViewHeader {
    fn shape() -> Shape {
        Shape::Record(vec![("streaming".into(), Shape::Bool)])
    }

    fn parse(line: &str, shape: &Shape) -> Result<Self, String> {
        let value = project_json_text(line, shape).map_err(|e| e.to_string())??;
        match value {
            Value::Record(fields) => match fields.first() {
                Some(Value::Bool(streaming)) => Ok(Self {
                    streaming: *streaming,
                }),
                _ => Err("field `streaming`: expected a bool".into()),
            },
            _ => Err("expected a JSON object".into()),
        }
    }
}

fn snippet(text: &str, max_chars: usize) -> String {
    let mut chars = text.chars();
    let head: String = chars.by_ref().take(max_chars).collect();
    if chars.next().is_some() {
        format!("{head}...")
    } else {
        head
    }
}

fn arg_str(args: &[Value], i: usize) -> &str {
    args.get(i).and_then(Value::as_str).unwrap_or("")
}

/// What the reader threads share with the source.
#[derive(Default)]
struct State {
    /// The view the source shows, as JSON text.
    shown: Option<String>,
    /// Bumped with each shown line, so the source decodes each line once.
    seen: u64,
    phase: Phase,
    changed: Option<Changed>,
    pending: bool,
}

#[derive(Default)]
struct Shared(Mutex<State>);

impl Shared {
    fn lock(&self) -> MutexGuard<'_, State> {
        self.0.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Announce the topic, or hold the announcement until the runner hands
    /// its announcer over.
    fn announce(&self) {
        let mut state = self.lock();
        match state.changed.clone() {
            Some(changed) => {
                drop(state);
                changed.topic(TOPIC);
            }
            None => state.pending = true,
        }
    }

    /// Record the first reason the worker failed, and show it.
    fn fail(&self, why: String) {
        let mut state = self.lock();
        if matches!(state.phase, Phase::Closing | Phase::Failed(_)) {
            return;
        }
        let _ = FAILED.set(why.clone());
        state.phase = Phase::Failed(why);
        drop(state);
        self.announce();
    }

    fn close(&self) {
        let mut state = self.lock();
        if !matches!(state.phase, Phase::Failed(_)) {
            state.phase = Phase::Closing;
        }
    }

    fn record_sent(&self) {
        let mut state = self.lock();
        match &mut state.phase {
            Phase::Streaming { sent } | Phase::Settled { sent, .. } => *sent += 1,
            Phase::Failed(_) | Phase::Closing => {}
        }
    }

    fn is_settled(&self) -> bool {
        matches!(self.lock().phase, Phase::Settled { .. })
    }

    fn on_view(&self, line: &str, header: ViewHeader) {
        let mut state = self.lock();
        let publish = match &mut state.phase {
            Phase::Streaming { sent } => {
                if !header.streaming {
                    let sent = *sent;
                    state.phase = Phase::Settled { sent, answered: 0 };
                }
                true
            }
            Phase::Settled { sent, answered } => {
                *answered += 1;
                *answered >= *sent
            }
            Phase::Failed(_) | Phase::Closing => return,
        };
        if publish {
            state.shown = Some(line.to_string());
            state.seen += 1;
            drop(state);
            self.announce();
        }
    }
}

/// Maximum byte length accepted for one NDJSON view line from the Bun worker (4 MiB).
const MAX_STDOUT_LINE_BYTES: u64 = 4 * 1024 * 1024;
/// Maximum bytes collected from the Bun worker's stderr diagnostic stream (16 KiB).
const MAX_STDERR_BYTES: u64 = 16 * 1024;

/// Read newline-delimited view snapshots from the worker until EOF or an
/// invalid line, then reap the worker and record any failure reason.
fn read_stdout(
    mut reader: impl BufRead,
    shared: &Shared,
    slot: &Mutex<Option<Child>>,
    stderr: Option<JoinHandle<String>>,
) {
    let header_shape = ViewHeader::shape();
    let mut raw = String::new();
    let mut bad_json: Option<String> = None;
    loop {
        raw.clear();
        let read = {
            let mut bounded = (&mut reader).take(MAX_STDOUT_LINE_BYTES + 1);
            bounded.read_line(&mut raw)
        };
        match read {
            Ok(0) | Err(_) => break,
            Ok(n) => {
                if n as u64 > MAX_STDOUT_LINE_BYTES {
                    bad_json = Some("worker view JSON exceeded size limit".into());
                    break;
                }
                // A line without a newline means the worker died mid-write;
                // keep the last complete view and report the failure.
                if !raw.ends_with('\n') {
                    break;
                }
                let line = raw.trim_end_matches(['\r', '\n']);
                match ViewHeader::parse(line, &header_shape) {
                    Ok(header) => shared.on_view(line, header),
                    Err(err) => {
                        bad_json = Some(format!(
                            "invalid JSON from the Bun worker ({err}): {}",
                            snippet(line, JSON_SNIPPET_CHARS)
                        ));
                        break;
                    }
                }
            }
        }
    }
    // stdout closed, or failed: end the worker so its stderr closes
    // and it is reaped now, then say why it stopped.
    end(slot);
    let text = stderr.and_then(|h| h.join().ok()).unwrap_or_default();
    let why = bad_json.unwrap_or_else(|| {
        let line = text.trim().lines().last().unwrap_or("");
        if !line.is_empty() {
            line.to_string()
        } else if shared.is_settled() {
            "the Bun worker stopped".into()
        } else {
            "the Bun worker stopped before the reply ended".into()
        }
    });
    shared.fail(why);
}

pub struct Worker {
    view: Shape,
    ack: Shape,
    shared: Arc<Shared>,
    child: Arc<Mutex<Option<Child>>>,
    stdin: Option<ChildStdin>,
    /// The decoded view, and the line count and failure it came from.
    cache: Option<(u64, bool, Value)>,
    started: bool,
}

/// The shape the plan declares for a source's answer.
fn answer_shape(plan: &Plan, name: &str) -> Shape {
    let row = plan
        .sources
        .iter()
        .find(|row| plan.str(row.name) == name)
        .unwrap_or_else(|| panic!("terminal.contract declares no source {name}"));
    Shape::from_plan(plan, row.ty).unwrap_or_else(|e| panic!("{name}'s shape: {e}"))
}

/// A value of `shape` with every field empty: 0, false, "" or [].
fn empty(shape: &Shape) -> Json {
    match shape {
        Shape::Number => json!(0),
        Shape::Bool => json!(false),
        Shape::String => json!(""),
        Shape::Unit | Shape::Option(_) => Json::Null,
        Shape::List(_) => json!([]),
        Shape::Record(fields) => Json::Object(
            fields
                .iter()
                .map(|(name, shape)| (name.clone(), empty(shape)))
                .collect(),
        ),
    }
}

fn field<'a>(shape: &'a Shape, name: &str) -> Option<&'a Shape> {
    match shape {
        Shape::Record(fields) => fields.iter().find(|(n, _)| n == name).map(|(_, s)| s),
        _ => None,
    }
}

fn lock_child(child: &Mutex<Option<Child>>) -> MutexGuard<'_, Option<Child>> {
    child.lock().unwrap_or_else(|e| e.into_inner())
}

/// Kill the worker if it still runs, and reap it.
fn end(child: &Mutex<Option<Child>>) {
    if let Some(mut child) = lock_child(child).take() {
        let _ = child.kill();
        let _ = child.wait();
    }
}

impl Worker {
    pub fn new(plan: &[u8]) -> Worker {
        let plan = Plan::decode_terminal(plan).expect("the embedded terminal plan decodes");
        Worker {
            view: answer_shape(&plan, "openuiView"),
            ack: answer_shape(&plan, "openuiAct"),
            shared: Arc::default(),
            child: Arc::default(),
            stdin: None,
            cache: None,
            started: false,
        }
    }

    /// `view` with the worker's failure added: no longer streaming, and one
    /// more error that says why.
    fn failed(&self, mut view: Json, why: &str) -> Json {
        let mut error = field(&self.view, "errors")
            .and_then(|list| match list {
                Shape::List(item) => Some(empty(item)),
                _ => None,
            })
            .unwrap_or_else(|| json!({}));
        error["source"] = json!("runtime");
        error["severity"] = json!("error");
        error["code"] = json!("worker");
        error["message"] = json!(why);
        view["streaming"] = json!(false);
        match view.get_mut("errors").and_then(Json::as_array_mut) {
            Some(errors) => errors.push(error),
            None => view["errors"] = json!([error]),
        }
        view
    }

    fn fallback_view(&self, name: &str) -> Json {
        let mut view = empty(&self.view);
        view["message"] = json!(name);
        view["streaming"] = json!(true);
        view
    }

    fn start(&mut self, name: &str, speed: &str) {
        self.started = true;
        let script = concat!(env!("CARGO_MANIFEST_DIR"), "/worker.ts");
        let bun = std::env::var_os("BUN").unwrap_or_else(|| "bun".into());
        let spawned = Command::new(&bun)
            .arg(script)
            .arg(name)
            .arg(speed)
            .env("OPENUI_TELEMETRY_DISABLED", "1")
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn();
        let mut child = match spawned {
            Ok(child) => child,
            Err(e) => {
                self.shared.fail(format!(
                    "cannot start {} (the terminal demo runs its bridge in Bun): {e}",
                    bun.to_string_lossy()
                ));
                return;
            }
        };
        self.stdin = child.stdin.take();
        let stderr = child.stderr.take().map(|err| {
            std::thread::spawn(move || {
                let mut text = String::new();
                let _ = err.take(MAX_STDERR_BYTES).read_to_string(&mut text);
                text
            })
        });
        let out = child.stdout.take();
        *lock_child(&self.child) = Some(child);
        let Some(out) = out else { return };
        let shared = self.shared.clone();
        let slot = self.child.clone();
        std::thread::spawn(move || read_stdout(BufReader::new(out), &shared, &slot, stderr));
    }

    fn view(&mut self, args: &[Value]) -> Result<Value, DataError> {
        let name = arg_str(args, 0);
        if !self.started {
            self.start(name, arg_str(args, 1));
        }
        let state = self.shared.lock();
        let (seen, in_flight, failed) = match &state.phase {
            Phase::Settled { sent, answered } if answered < sent => (state.seen, true, None),
            Phase::Failed(why) => (state.seen, false, Some(why.clone())),
            Phase::Streaming { .. } | Phase::Settled { .. } | Phase::Closing => {
                (state.seen, false, None)
            }
        };
        if in_flight {
            drop(state);
            // Another keystroke may arrive after the worker published a view
            // and before the host reads it; never decode or cache a stale
            // pre-action snapshot while actions are still unanswered.
            if let Some((_, _, value)) = &self.cache {
                return Ok(value.clone());
            }
            let view = self.fallback_view(name);
            return from_json(&view, &self.view)
                .map_err(|e| DataError::BadArguments(format!("the worker's view: {e}")));
        }
        if let Some((at, was_failed, value)) = &self.cache {
            if *at == seen && *was_failed == failed.is_some() {
                return Ok(value.clone());
            }
        }
        let shown = state.shown.clone();
        drop(state);
        let is_failed = failed.is_some();
        let bad = |e: String| DataError::BadArguments(format!("the worker's view: {e}"));
        let value = match (shown, failed) {
            (Some(line), None) => from_json_text(&line, &self.view).map_err(bad)?,
            (shown, failed) => {
                let mut view = match shown {
                    Some(line) => {
                        serde_json::from_str(&line).unwrap_or_else(|_| self.fallback_view(name))
                    }
                    None => self.fallback_view(name),
                };
                if let Some(why) = failed {
                    view = self.failed(view, &why);
                }
                from_json(&view, &self.view).map_err(bad)?
            }
        };
        self.cache = Some((seen, is_failed, value.clone()));
        Ok(value)
    }

    fn act(&mut self, args: &[Value]) -> Result<Value, DataError> {
        let kind = ActionKind::parse(arg_str(args, 1)).map_err(DataError::BadArguments)?;
        let action = WorkerAction {
            id: arg_str(args, 0),
            kind,
            value: arg_str(args, 2),
        };
        let line = action.to_json();
        let sent = match self.stdin.as_mut() {
            Some(stdin) => {
                self.shared.record_sent();
                writeln!(stdin, "{line}").and_then(|_| stdin.flush())
            }
            None => Err(std::io::Error::other("it is not running")),
        };
        let mut ack = empty(&self.ack);
        ack["ok"] = json!(sent.is_ok());
        if let Err(e) = sent {
            let why = format!("cannot send an action to the Bun worker: {e}");
            ack["error"] = json!(why);
            self.shared.fail(why);
        }
        from_json(&ack, &self.ack).map_err(DataError::BadArguments)
    }
}

impl Drop for Worker {
    fn drop(&mut self) {
        self.shared.close();
        // Closing stdin ends the worker; kill it in case it is mid-stream.
        self.stdin = None;
        end(&self.child);
    }
}

impl exact_runner::HostWork for Worker {}

impl DataSource for Worker {
    fn query(&mut self, source: &str, args: &[Value]) -> Result<Value, DataError> {
        match source {
            "openuiView" => self.view(args),
            "openuiAct" => self.act(args),
            other => Err(DataError::UnknownSource(other.into())),
        }
    }

    fn answer(
        &mut self,
        store: &mut Store,
        source: &str,
        args: &[Value],
    ) -> Result<Answer, DataError> {
        if source == "openuiView" {
            store.observe_topic(TOPIC);
        }
        self.query(source, args).map(Answer::Now)
    }

    fn changes(&mut self, changed: Changed) {
        let mut state = self.shared.lock();
        state.changed = Some(changed.clone());
        if std::mem::take(&mut state.pending) {
            drop(state);
            changed.topic(TOPIC);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Cursor;

    fn test_view_shape() -> Shape {
        let error_shape = Shape::Record(vec![
            ("source".into(), Shape::String),
            ("severity".into(), Shape::String),
            ("code".into(), Shape::String),
            ("message".into(), Shape::String),
        ]);
        Shape::Record(vec![
            ("message".into(), Shape::String),
            ("streaming".into(), Shape::Bool),
            ("revision".into(), Shape::Number),
            ("errors".into(), Shape::List(Box::new(error_shape))),
        ])
    }

    fn test_ack_shape() -> Shape {
        Shape::Record(vec![
            ("ok".into(), Shape::Bool),
            ("error".into(), Shape::String),
        ])
    }

    fn test_worker() -> Worker {
        Worker {
            view: test_view_shape(),
            ack: test_ack_shape(),
            shared: Arc::default(),
            child: Arc::default(),
            stdin: None,
            cache: None,
            started: true,
        }
    }

    fn view_line(message: &str, streaming: bool, revision: u64) -> String {
        json!({
            "message": message,
            "streaming": streaming,
            "revision": revision,
            "errors": [],
        })
        .to_string()
    }

    fn record_fields(value: &Value) -> &[Value] {
        match value {
            Value::Record(fields) => fields,
            other => panic!("expected Value::Record, got {other:?}"),
        }
    }

    #[test]
    fn phase_transitions_streaming_to_settled_and_action_gating() {
        let shared = Shared::default();
        assert_eq!(shared.lock().phase, Phase::Streaming { sent: 0 });

        let s1 = view_line("order", true, 1);
        shared.on_view(&s1, ViewHeader { streaming: true });
        {
            let state = shared.lock();
            assert_eq!(state.phase, Phase::Streaming { sent: 0 });
            assert_eq!(state.shown.as_deref(), Some(s1.as_str()));
            assert_eq!(state.seen, 1);
        }

        let s2 = view_line("order", false, 2);
        shared.on_view(&s2, ViewHeader { streaming: false });
        {
            let state = shared.lock();
            assert_eq!(
                state.phase,
                Phase::Settled {
                    sent: 0,
                    answered: 0
                }
            );
            assert_eq!(state.shown.as_deref(), Some(s2.as_str()));
            assert_eq!(state.seen, 2);
        }

        shared.record_sent();
        shared.record_sent();
        assert_eq!(
            shared.lock().phase,
            Phase::Settled {
                sent: 2,
                answered: 0
            }
        );

        // First action answer arrives while a second action is still in flight:
        // must not overwrite `shown` or bump `seen`.
        let a1 = view_line("order-a1", false, 3);
        shared.on_view(&a1, ViewHeader { streaming: false });
        {
            let state = shared.lock();
            assert_eq!(
                state.phase,
                Phase::Settled {
                    sent: 2,
                    answered: 1
                }
            );
            assert_eq!(state.shown.as_deref(), Some(s2.as_str()));
            assert_eq!(state.seen, 2);
        }

        // Second action answer catches up: publishes and bumps `seen`.
        let a2 = view_line("order-a2", false, 4);
        shared.on_view(&a2, ViewHeader { streaming: false });
        {
            let state = shared.lock();
            assert_eq!(
                state.phase,
                Phase::Settled {
                    sent: 2,
                    answered: 2
                }
            );
            assert_eq!(state.shown.as_deref(), Some(a2.as_str()));
            assert_eq!(state.seen, 3);
        }
    }

    #[test]
    fn phase_preserves_actions_queued_during_streaming() {
        let shared = Shared::default();
        shared.record_sent();
        assert_eq!(shared.lock().phase, Phase::Streaming { sent: 1 });

        let settled = view_line("order", false, 1);
        shared.on_view(&settled, ViewHeader { streaming: false });
        assert_eq!(
            shared.lock().phase,
            Phase::Settled {
                sent: 1,
                answered: 0
            }
        );

        let after_action = view_line("order-after", false, 2);
        shared.on_view(&after_action, ViewHeader { streaming: false });
        let state = shared.lock();
        assert_eq!(
            state.phase,
            Phase::Settled {
                sent: 1,
                answered: 1
            }
        );
        assert_eq!(state.shown.as_deref(), Some(after_action.as_str()));
    }

    #[test]
    fn view_holds_cached_snapshot_while_actions_in_flight() {
        let mut worker = test_worker();
        let settled = view_line("initial", false, 1);
        worker
            .shared
            .on_view(&settled, ViewHeader { streaming: false });

        let args = [Value::str("order"), Value::str("")];
        let first = worker.view(&args).expect("settled view decodes");
        assert_eq!(record_fields(&first)[0], Value::str("initial"));
        assert_eq!(record_fields(&first)[2], Value::Number(1.0));

        // Action 1 completes in the worker before the host reads, then Action 2
        // is sent before `view()` runs: must hold cached revision 1.
        worker.shared.record_sent();
        let a1 = view_line("after-a1", false, 2);
        worker.shared.on_view(&a1, ViewHeader { streaming: false });
        worker.shared.record_sent();

        let held = worker.view(&args).expect("cached view held");
        assert_eq!(record_fields(&held)[0], Value::str("initial"));
        assert_eq!(record_fields(&held)[2], Value::Number(1.0));

        let a2 = view_line("after-a2", false, 3);
        worker.shared.on_view(&a2, ViewHeader { streaming: false });
        let latest = worker.view(&args).expect("post-action view decodes");
        assert_eq!(record_fields(&latest)[0], Value::str("after-a2"));
        assert_eq!(record_fields(&latest)[2], Value::Number(3.0));
    }

    #[test]
    fn view_with_empty_cache_never_decodes_or_caches_stale_snapshot() {
        let mut worker = test_worker();
        let stale = view_line("stale-pre-action", false, 1);
        worker
            .shared
            .on_view(&stale, ViewHeader { streaming: false });
        worker.shared.record_sent();
        assert!(worker.cache.is_none());

        let args = [Value::str("order"), Value::str("")];
        let placeholder = worker
            .view(&args)
            .expect("empty-cache in-flight view returns placeholder");
        let fields = record_fields(&placeholder);
        assert_eq!(fields[0], Value::str("order"));
        assert_eq!(fields[1], Value::Bool(true));
        assert_eq!(fields[2], Value::Number(0.0));
        assert!(
            worker.cache.is_none(),
            "in-flight placeholder must not populate cache"
        );

        let fresh = view_line("post-action", false, 2);
        worker
            .shared
            .on_view(&fresh, ViewHeader { streaming: false });
        let decoded = worker.view(&args).expect("settled answer decodes");
        let fields = record_fields(&decoded);
        assert_eq!(fields[0], Value::str("post-action"));
        assert_eq!(fields[1], Value::Bool(false));
        assert_eq!(fields[2], Value::Number(2.0));
        assert!(worker.cache.is_some());
    }

    #[test]
    fn read_stdout_reports_corrupt_json_with_error_and_truncated_snippet() {
        let shared = Shared::default();
        let slot = Mutex::new(None);
        let valid = view_line("order", true, 1);
        let bad_payload = format!("{{\"broken\": \"{}\"", "é".repeat(160));
        let input = format!("{valid}\n{bad_payload}\n");

        read_stdout(Cursor::new(input.as_bytes()), &shared, &slot, None);

        let state = shared.lock();
        assert_eq!(state.shown.as_deref(), Some(valid.as_str()));
        match &state.phase {
            Phase::Failed(why) => {
                assert!(
                    why.contains("invalid JSON from the Bun worker"),
                    "unexpected error: {why}"
                );
                assert!(why.contains("{\"broken\":"), "missing snippet: {why}");
                assert!(why.ends_with("..."), "long snippet not truncated: {why}");
                assert!(
                    !why.contains("the Bun worker stopped"),
                    "fell back to generic message: {why}"
                );
            }
            other => panic!("expected Phase::Failed, got {other:?}"),
        }
    }

    #[test]
    fn read_stdout_mid_line_eof_prefers_stderr_over_generic_error() {
        let shared = Shared::default();
        let slot = Mutex::new(None);
        let valid = view_line("order", true, 1);
        let input = format!("{valid}\n{{\"streaming\":false");
        let stderr = std::thread::spawn(|| "first line\ndied mid-line\n".to_string());

        read_stdout(Cursor::new(input.as_bytes()), &shared, &slot, Some(stderr));

        let state = shared.lock();
        assert_eq!(state.shown.as_deref(), Some(valid.as_str()));
        assert_eq!(state.phase, Phase::Failed("died mid-line".into()));
    }

    #[test]
    fn read_stdout_eof_without_stderr_distinguishes_streaming_and_settled() {
        let slot = Mutex::new(None);

        let streaming = Shared::default();
        let input = format!("{}\n", view_line("order", true, 1));
        read_stdout(Cursor::new(input.as_bytes()), &streaming, &slot, None);
        assert_eq!(
            streaming.lock().phase,
            Phase::Failed("the Bun worker stopped before the reply ended".into())
        );

        let settled = Shared::default();
        let input = format!("{}\n", view_line("order", false, 1));
        read_stdout(Cursor::new(input.as_bytes()), &settled, &slot, None);
        assert_eq!(
            settled.lock().phase,
            Phase::Failed("the Bun worker stopped".into())
        );
    }

    #[test]
    fn closing_suppresses_failure_and_ignores_late_views() {
        let shared = Shared::default();
        let slot = Mutex::new(None);
        shared.close();

        let input = format!("{}\nnot-json\n", view_line("order", true, 1));
        read_stdout(Cursor::new(input.as_bytes()), &shared, &slot, None);
        shared.fail("late failure".into());

        let state = shared.lock();
        assert_eq!(state.phase, Phase::Closing);
        assert!(state.shown.is_none());
        assert_eq!(state.seen, 0);
    }

    #[test]
    fn fail_keeps_first_reason() {
        let shared = Shared::default();
        shared.fail("first reason".into());
        shared.fail("second reason".into());
        assert_eq!(shared.lock().phase, Phase::Failed("first reason".into()));
    }

    #[test]
    fn action_kind_and_act_reject_unknown_kinds() {
        assert_eq!(ActionKind::parse("press"), Ok(ActionKind::Press));
        assert_eq!(ActionKind::parse("edit"), Ok(ActionKind::Edit));
        assert!(ActionKind::parse("click").is_err());
        assert!(ActionKind::parse("").is_err());

        let action = WorkerAction {
            id: "node:1",
            kind: ActionKind::Edit,
            value: "hello",
        };
        assert_eq!(
            action.to_json(),
            json!({ "id": "node:1", "kind": "edit", "value": "hello" })
        );

        let mut worker = test_worker();
        let err = worker
            .act(&[Value::str("node:1"), Value::str("bogus"), Value::str("")])
            .expect_err("unknown action kind must be rejected");
        match err {
            DataError::BadArguments(msg) => assert!(msg.contains("bogus"), "{msg}"),
            other => panic!("expected BadArguments, got {other:?}"),
        }
        assert_eq!(worker.shared.lock().phase, Phase::Streaming { sent: 0 });
    }

    #[test]
    fn view_header_projects_streaming_and_rejects_malformed() {
        let shape = ViewHeader::shape();
        assert_eq!(
            ViewHeader::parse(
                r#"{"nodes":[1,2],"streaming":true,"extra":{"a":1}}"#,
                &shape
            ),
            Ok(ViewHeader { streaming: true })
        );
        assert_eq!(
            ViewHeader::parse(r#"{"streaming":false}"#, &shape),
            Ok(ViewHeader { streaming: false })
        );
        assert!(ViewHeader::parse(r#"{}"#, &shape).is_err());
        assert!(ViewHeader::parse(r#"{"streaming":"false"}"#, &shape).is_err());
        assert!(ViewHeader::parse(r#"not json"#, &shape).is_err());
    }
}
