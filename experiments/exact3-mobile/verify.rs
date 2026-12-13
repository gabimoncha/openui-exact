// Run the actual mobile bytecode against the reference bridge, including
// the fresh JS realm and typed plan boundary on every call.
use exact_js_ibex::IbexAppCarrier;
use exact_plan::Value;
use serde::Deserialize;
use std::{env, fs, path::PathBuf};

#[derive(Deserialize)]
struct Case {
    mood: String,
    state: Vec<String>,
    tap: String,
    active: Vec<String>,
    pair: String,
    total: String,
}

fn call(vm: &mut IbexAppCarrier, source: &str, args: Vec<Value>) -> Vec<Value> {
    let (bytes, _) = vm
        .invoke_bytes(source, &Value::list(args).to_bytes())
        .expect("Ibex call");
    let Value::Record(fields) = Value::from_bytes(&bytes).unwrap() else {
        panic!("expected a record from {source}");
    };
    fields.to_vec()
}

fn main() {
    let app = PathBuf::from(env::args_os().nth(1).expect("app directory"));
    let read = |file: &str| fs::read(app.join(file)).unwrap();
    let mut vm =
        IbexAppCarrier::from_bytes(&read("app.plan"), read("app.ibc"), Default::default()).unwrap();
    let cases: Vec<Case> = serde_json::from_slice(&read("cases.json")).unwrap();
    assert!(!cases.is_empty());
    for (mood, title) in [
        ("space", "Echo Nine"),
        ("comedy", "Plus Two"),
        ("mystery", "Low Water"),
    ] {
        for phase in 0..3 {
            let frame = call(
                &mut vm,
                "movie",
                vec![Value::str(mood), Value::Number(phase as f64)],
            );
            assert_eq!(frame[0], Value::str(title));
            assert_eq!(frame[1].as_str().unwrap().is_empty(), phase == 0);
            let Value::List(rows) = &frame[4] else {
                panic!("expected rows")
            };
            assert_eq!(rows.len(), if phase == 2 { 4 } else { 0 });
        }
    }

    for case in &cases {
        let mut bindings = Value::list(vec![]);
        let mut pick = |seat: &str| {
            let args = vec![Value::str(&case.mood), bindings.clone(), Value::str(seat)];
            let result = call(&mut vm, "pick", args);
            bindings = result[0].clone();
            result
        };
        for seat in &case.state {
            pick(seat);
        }
        let result = pick(&case.tap);
        let active = Value::list(case.active.iter().map(|s| Value::str(s)).collect());
        assert_eq!(result[1], active, "{:?} + {}", case.state, case.tap);
        assert_eq!(result[2], Value::str(&case.pair));
        assert_eq!(result[3], Value::str(&case.total));
    }
    assert_eq!(vm.retire_replacements(), 0);
    println!(
        "Passed 9 reply frames and {} seat transitions in Ibex",
        cases.len()
    );
}
