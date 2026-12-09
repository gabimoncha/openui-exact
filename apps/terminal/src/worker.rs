//! The data source: a Bun worker (`../worker.ts`) that plays a recording
//! through the openui-exact bridge and talks newline-delimited JSON.
//!
//! - `openuiView(name, speed)` → `OpenUIView`, watching the topic "ui". The
//!   first read starts the worker; a reader thread keeps the last line it
//!   wrote and announces the topic, and the runner reads again. The JSON is
//!   decoded on the runner's thread, by the shape the plan declares.
//! - `openuiAct(id, kind, value)` → `OpenUIAck`: the action goes to the
//!   worker's stdin; the view it causes arrives as the next line.
//!
//! Until the first line, the view is an empty one that is `streaming`, so a
//! `--print` waits. When the worker cannot start or ends early, the view
//! stops streaming and holds one error that says why.

use exact_js_value::{from_json, from_json_text, Shape};
use exact_plan::{Plan, Value};
use exact_runner::{Answer, Changed, DataError, DataSource, Store};
use serde_json::{json, Value as Json};
use std::io::{BufRead, BufReader, Read, Write};
use std::process::{Child, ChildStdin, Command, Stdio};
use std::sync::{Arc, Mutex, MutexGuard};

const TOPIC: &str = "ui";

/// What the reader threads share with the source.
#[derive(Default)]
struct State {
    /// The last view the worker wrote, as JSON text.
    line: Option<String>,
    /// Bumped with each line, so the source decodes each line once.
    seen: u64,
    /// Why the worker stopped before its stream ended.
    failed: Option<String>,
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
}

pub struct Worker {
    view: Shape,
    ack: Shape,
    shared: Arc<Shared>,
    child: Option<Child>,
    stdin: Option<ChildStdin>,
    /// The decoded view and the line count it came from.
    cache: Option<(u64, Value)>,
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

impl Worker {
    pub fn new(plan: &[u8]) -> Worker {
        let plan = Plan::decode_terminal(plan).expect("the embedded terminal plan decodes");
        Worker {
            view: answer_shape(&plan, "openuiView"),
            ack: answer_shape(&plan, "openuiAct"),
            shared: Arc::default(),
            child: None,
            stdin: None,
            cache: None,
            started: false,
        }
    }

    /// The view before the worker's first line, or after it failed.
    fn placeholder(&self, message: &str, failed: Option<&str>) -> Result<Value, DataError> {
        let mut view = empty(&self.view);
        view["message"] = json!(message);
        view["streaming"] = json!(failed.is_none());
        if let Some(why) = failed {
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
            view["errors"] = json!([error]);
        }
        from_json(&view, &self.view).map_err(DataError::BadArguments)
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
                self.shared.lock().failed = Some(format!(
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
        if let Some(out) = child.stdout.take() {
            let shared = self.shared.clone();
            std::thread::spawn(move || {
                let mut ended = false;
                for line in BufReader::new(out).lines() {
                    let Ok(line) = line else { break };
                    // The last view of a stream says `"streaming":false`.
                    ended |= line.contains("\"streaming\":false");
                    let mut state = shared.lock();
                    state.line = Some(line);
                    state.seen += 1;
                    drop(state);
                    shared.announce();
                }
                if !ended {
                    // stderr closes with the worker, so its reader ends too.
                    let text = stderr.and_then(|h| h.join().ok()).unwrap_or_default();
                    let why = text.trim().lines().last().unwrap_or("").to_string();
                    let mut state = shared.lock();
                    state.failed = Some(if why.is_empty() {
                        "the Bun worker stopped before the reply ended".into()
                    } else {
                        why
                    });
                    drop(state);
                    shared.announce();
                }
            });
        }
        self.child = Some(child);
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
        if let Some(why) = state.failed.clone() {
            drop(state);
            return self.placeholder(&name, Some(&why));
        }
        let seen = state.seen;
        if let Some((at, value)) = &self.cache {
            if *at == seen {
                return Ok(value.clone());
            }
        }
        let Some(line) = state.line.clone() else {
            drop(state);
            return self.placeholder(&name, None);
        };
        drop(state);
        let value = from_json_text(&line, &self.view)
            .map_err(|e| DataError::BadArguments(format!("the worker's view: {e}")))?;
        self.cache = Some((seen, value.clone()));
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
        let sent = self.stdin.as_mut().is_some_and(|stdin| {
            writeln!(stdin, "{line}")
                .and_then(|_| stdin.flush())
                .is_ok()
        });
        let mut ack = empty(&self.ack);
        ack["ok"] = json!(sent);
        if !sent {
            ack["error"] = json!("the Bun worker is not running");
        }
        from_json(&ack, &self.ack).map_err(DataError::BadArguments)
    }
}

impl Drop for Worker {
    fn drop(&mut self) {
        // Closing stdin ends the worker; kill it in case it is mid-stream.
        self.stdin = None;
        if let Some(mut child) = self.child.take() {
            let _ = child.kill();
            let _ = child.wait();
        }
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
