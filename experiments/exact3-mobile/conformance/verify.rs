// Run lang-core's Exact entry, compiled to the app's bytecode, on every case
// in Ibex, and compare each step's ParseResult with the reference's.
//   cargo run -p exact-js-ibex --example openui_conformance -- <app dir with app.plan, app.ibc, cases.json>
use exact_js_ibex::IbexAppCarrier;
use exact_plan::Value as Plan;
use serde::Deserialize;
use serde_json::Value;
use std::{collections::BTreeMap, env, fs, path::PathBuf, process::ExitCode};

#[derive(Deserialize)]
struct Library {
    schema: String,
    root: String,
}

#[derive(Deserialize)]
struct Skipped {
    name: String,
    reason: String,
}

#[derive(Deserialize)]
struct Fixtures {
    total: usize,
    parsed: usize,
    skipped: Vec<Skipped>,
}

#[derive(Deserialize)]
struct Case {
    name: String,
    library: String,
    steps: Vec<Value>,
    expected: Vec<Value>,
}

#[derive(Deserialize)]
struct Cases {
    libraries: BTreeMap<String, Library>,
    fixtures: Fixtures,
    cases: Vec<Case>,
}

const SHOWN: usize = 20;

fn clip(value: &Value) -> String {
    let text = value.to_string();
    match text.char_indices().nth(160) {
        Some((end, _)) => format!("{}…", &text[..end]),
        None => text,
    }
}

/// The first difference as `path: got ≠ want`. Keys compare in any order.
fn differ(path: String, got: &Value, want: &Value) -> Option<String> {
    match (got, want) {
        (Value::Object(a), Value::Object(b)) => a
            .keys()
            .chain(b.keys().filter(|k| !a.contains_key(*k)))
            .find_map(|key| match (a.get(key), b.get(key)) {
                (Some(x), Some(y)) => differ(format!("{path}.{key}"), x, y),
                _ => Some(format!("{path}.{key}: property present on only one side")),
            }),
        (Value::Array(a), Value::Array(b)) if a.len() == b.len() => a
            .iter()
            .zip(b)
            .enumerate()
            .find_map(|(i, (x, y))| differ(format!("{path}[{i}]"), x, y)),
        (Value::Number(a), Value::Number(b)) if a.as_f64() == b.as_f64() => None,
        _ if got == want => None,
        _ => Some(format!("{path}: {} ≠ {}", clip(got), clip(want))),
    }
}

/// One Ibex call: `conform(schema, root, steps)` returns every step's ParseResult as JSON.
fn conform(
    vm: &mut IbexAppCarrier,
    library: &Library,
    steps: &[Value],
) -> Result<Vec<Value>, String> {
    let steps = serde_json::to_string(steps).unwrap();
    let args = Plan::list(vec![
        Plan::str(&library.schema),
        Plan::str(&library.root),
        Plan::str(&steps),
    ]);
    let (bytes, _) = vm
        .invoke_bytes("conform", &args.to_bytes())
        .map_err(|fault| format!("{fault:?}"))?;
    let reply = Plan::from_bytes(&bytes).map_err(|e| format!("{e:?}"))?;
    let text = reply.as_str().ok_or("expected a string reply")?;
    serde_json::from_str(text).map_err(|e| e.to_string())
}

fn main() -> ExitCode {
    let app = PathBuf::from(env::args_os().nth(1).expect("app directory"));
    let read = |file: &str| fs::read(app.join(file)).unwrap_or_else(|e| panic!("{file}: {e}"));
    let mut vm =
        IbexAppCarrier::from_bytes(&read("app.plan"), read("app.ibc"), Default::default()).unwrap();
    let Cases {
        libraries,
        fixtures,
        cases,
    } = serde_json::from_slice(&read("cases.json")).unwrap();
    assert!(!cases.is_empty());
    assert_eq!(fixtures.parsed + fixtures.skipped.len(), fixtures.total);

    let mut failures = Vec::new();
    let mut steps = 0;
    for case in &cases {
        assert_eq!(case.steps.len(), case.expected.len(), "{}", case.name);
        steps += case.steps.len();
        let library = &libraries[&case.library];
        let failure = match conform(&mut vm, library, &case.steps) {
            Err(error) => Some(format!("Ibex call failed: {error}")),
            Ok(got) if got.len() != case.expected.len() => Some(format!(
                "{} results, expected {}",
                got.len(),
                case.expected.len()
            )),
            Ok(got) => got
                .iter()
                .zip(&case.expected)
                .enumerate()
                .find_map(|(i, (got, want))| {
                    differ(String::new(), got, want)
                        .map(|diff| format!("step {i} {}: {diff}", clip(&case.steps[i])))
                }),
        };
        if let Some(failure) = failure {
            failures.push(format!("{}: {failure}", case.name));
        }
    }
    assert_eq!(vm.retire_replacements(), 0);

    for skipped in &fixtures.skipped {
        println!("Skipped {}: {}", skipped.name, skipped.reason);
    }
    for failure in failures.iter().take(SHOWN) {
        eprintln!("FAIL {failure}");
    }
    if failures.len() > SHOWN {
        eprintln!("… and {} more", failures.len() - SHOWN);
    }
    let summary = format!(
        "{} of {} cases ({steps} steps; {} of {} spec fixtures parsed) in Ibex",
        cases.len() - failures.len(),
        cases.len(),
        fixtures.parsed,
        fixtures.total,
    );
    if failures.is_empty() {
        println!("Passed {summary}");
        ExitCode::SUCCESS
    } else {
        eprintln!("Failed: passed {summary}");
        ExitCode::FAILURE
    }
}
