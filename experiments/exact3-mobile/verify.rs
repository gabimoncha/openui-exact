// Run the actual mobile bytecode against the reference bridge, including
// the fresh JS realm and typed plan boundary on every call.
use exact_js_ibex::IbexAppCarrier;
use exact_plan::Value;
use serde::Deserialize;
use std::{env, fs, path::PathBuf};

#[derive(Deserialize)]
struct Show {
    mood: String,
    title: String,
    frames: [String; 3],
}

#[derive(Deserialize)]
struct Data {
    checks: Vec<Case>,
    shows: Vec<Show>,
    held: String,
    sold: String,
    extra: String,
}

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

fn inventory(vm: &mut IbexAppCarrier, held: &str, sold: &str, extra: &str) {
    let unavailable = call(vm, "movie", vec![Value::str(held), Value::Bool(true)]);
    assert!(unavailable[3].as_str().unwrap().starts_with("Friday"));
    let Value::List(rows) = &unavailable[4] else {
        panic!("expected rows")
    };
    let mut available = vec![];
    for row in rows.iter() {
        let Value::Record(r) = row else { panic!() };
        let Value::List(chairs) = &r[1] else { panic!() };
        for chair in chairs.iter() {
            let Value::Record(c) = chair else { panic!() };
            if c[1] == Value::Bool(true) {
                available.push(c[0].as_str().unwrap());
            }
        }
    }
    assert_eq!(available, ["A2", "A3", "D6", "D7"]);
    let sold_out = call(vm, "movie", vec![Value::str(sold), Value::Bool(true)]);
    assert!(sold_out[5].as_str().unwrap().contains("No pairs left"));
    let selection = call(
        vm,
        "pick",
        vec![
            Value::str("space"),
            Value::str(extra),
            Value::list(vec![Value::str("$captions")]),
            Value::str("B5"),
        ],
    );
    assert_eq!(selection[1], Value::list(vec![Value::str("B5")]));
}

fn main() {
    let app = PathBuf::from(env::args_os().nth(1).expect("app directory"));
    let read = |file: &str| fs::read(app.join(file)).unwrap();
    let mut vm =
        IbexAppCarrier::from_bytes(&read("app.plan"), read("app.ibc"), Default::default()).unwrap();
    let Data {
        checks: cases,
        shows,
        held,
        sold,
        extra,
    } = serde_json::from_slice(&read("cases.json")).unwrap();
    assert_eq!(cases.len(), 396);
    assert_eq!(shows.len(), 3);
    for show in &shows {
        for phase in 0..3 {
            let frame = call(
                &mut vm,
                "movie",
                vec![Value::str(&show.frames[phase]), Value::Bool(phase == 2)],
            );
            assert_eq!(frame[0], Value::str(&show.title));
            assert_eq!(frame[1].as_str().unwrap().is_empty(), phase == 0);
            let Value::List(rows) = &frame[4] else {
                panic!("expected rows")
            };
            assert_eq!(rows.len(), if phase == 2 { 4 } else { 0 });
        }
    }

    inventory(&mut vm, &held, &sold, &extra);
    for case in &cases {
        let show = shows.iter().find(|s| s.mood == case.mood).unwrap();
        let mut bindings = Value::list(vec![]);
        let mut pick = |seat: &str| {
            let args = vec![
                Value::str(&case.mood),
                Value::str(&show.frames[2]),
                bindings.clone(),
                Value::str(seat),
            ];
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
    let refused = Value::list(vec![
        Value::str("space"),
        Value::str(&held),
        Value::list(vec![]),
        Value::str("B4"),
    ]);
    assert!(vm.invoke_bytes("pick", &refused.to_bytes()).is_err());
    println!(
        "Passed 9 reply frames and {} seat transitions in Ibex",
        cases.len()
    );
}
