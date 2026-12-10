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

use exact_js_value::{from_json, from_json_text, Shape};
use exact_plan::{Plan, Value};
use exact_runner::{Answer, Changed, DataError, DataSource, Store};
use serde_json::{json, Value as Json};
use std::io::{BufRead, BufReader, Read, Write};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{Arc, Mutex, MutexGuard, OnceLock};

const TOPIC: &str = "ui";

/// Why the worker failed, once it did: `main` exits non-zero with it.
pub static FAILED: OnceLock<String> = OnceLock::new();

/// What the reader threads share with the source.
#[derive(Default)]
struct State {
    /// The view the source shows, as JSON text.
    shown: Option<String>,
    /// Bumped with each shown line, so the source decodes each line once.
    seen: u64,
    /// Whether the worker wrote its stream's last view.
    ended: bool,
    /// Actions written to the worker, and the views it answered them with.
    sent: u64,
    answered: u64,
    /// Why the worker stopped or cannot take an action.
    failed: Option<String>,
    /// The source is being dropped: the worker's end is no failure.
    closing: bool,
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
        if state.closing || state.failed.is_some() {
            return;
        }
        let _ = FAILED.set(why.clone());
        state.failed = Some(why);
        drop(state);
        self.announce();
    }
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
        let stderr = child.stderr.take().map(|mut err| {
            std::thread::spawn(move || {
                let mut text = String::new();
                let _ = err.read_to_string(&mut text);
                text
            })
        });
        let out = child.stdout.take();
        *lock_child(&self.child) = Some(child);
        let Some(out) = out else { return };
        let shared = self.shared.clone();
        let slot = self.child.clone();
        std::thread::spawn(move || {
            let mut reader = BufReader::new(out);
            let mut raw = String::new();
            loop {
                raw.clear();
                match reader.read_line(&mut raw) {
                    Ok(0) | Err(_) => break,
                    Ok(_) => {
                        // A line without a newline means the worker died mid-write;
                        // keep the last complete view and report the failure.
                        if !raw.ends_with('\n') {
                            break;
                        }
                        let line = raw.trim_end_matches(['\r', '\n']);
                        let Ok(view) = serde_json::from_str::<Json>(line) else {
                            break;
                        };
                        let mut state = shared.lock();
                        if state.ended {
                            state.answered += 1;
                        } else {
                            // The last view of a stream says `"streaming":false`.
                            state.ended = view["streaming"] == Json::Bool(false);
                        }
                        // A stream's view shows at once; an action's, once every
                        // action sent has its answer.
                        let stream = !state.ended || state.answered == 0;
                        if stream || state.answered >= state.sent {
                            state.shown = Some(line.to_string());
                            state.seen += 1;
                            drop(state);
                            shared.announce();
                        }
                    }
                }
            }
            // stdout closed, or failed: end the worker so its stderr closes
            // and it is reaped now, then say why it stopped.
            end(&slot);
            let text = stderr.and_then(|h| h.join().ok()).unwrap_or_default();
            let why = text.trim().lines().last().unwrap_or("").to_string();
            let ended = shared.lock().ended;
            shared.fail(match (why.is_empty(), ended) {
                (false, _) => why,
                (true, false) => "the Bun worker stopped before the reply ended".into(),
                (true, true) => "the Bun worker stopped".into(),
            });
        });
    }

    fn view(&mut self, args: &[Value]) -> Result<Value, DataError> {
        let text = |i: usize| {
            args.get(i)
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string()
        };
        let name = text(0);
        if !self.started {
            self.start(&name, &text(1));
        }
        let state = self.shared.lock();
        let (seen, failed) = (state.seen, state.failed.clone());
        if let Some((at, was_failed, value)) = &self.cache {
            // Another keystroke may arrive after the worker published a view
            // and before the host reads it; hold the cached view until every
            // sent action has its answer so an older revision cannot overwrite
            // the field's draft.
            if failed.is_none() && state.ended && state.answered < state.sent {
                return Ok(value.clone());
            }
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
                let fallback = || {
                    let mut view = empty(&self.view);
                    view["message"] = json!(name);
                    view["streaming"] = json!(true);
                    view
                };
                let mut view = match shown {
                    Some(line) => serde_json::from_str(&line).unwrap_or_else(|_| fallback()),
                    None => fallback(),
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
        let text = |i: usize| {
            args.get(i)
                .and_then(Value::as_str)
                .unwrap_or("")
                .to_string()
        };
        let line = json!({ "id": text(0), "kind": text(1), "value": text(2) });
        let sent = match self.stdin.as_mut() {
            Some(stdin) => {
                self.shared.lock().sent += 1;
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
        self.shared.lock().closing = true;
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
