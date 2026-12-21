// Invoke the packed renderer through the same Ibex carrier as an app.
// Every invocation gets a fresh realm. Only the returned checkpoint can
// carry state to the next action. No source text is known at compile time.
use exact_js_ibex::IbexAppCarrier;
use exact_plan::Value;
use serde_json::Value as Json;
use std::{env, fs, path::PathBuf};

fn main() {
    let dir = PathBuf::from(env::args_os().nth(1).unwrap());
    let read = |file: &str| fs::read(dir.join(file)).unwrap();
    let mut vm =
        IbexAppCarrier::from_bytes(&read("app.plan"), read("app.ibc"), Default::default()).unwrap();
    let journeys: Vec<Vec<Vec<Json>>> = serde_json::from_slice(&read("cases.json")).unwrap();
    let mut replies = vec![];
    for steps in journeys {
        let mut checkpoint = String::new();
        for mut args in steps {
            if args[5] == true {
                args[5] = Json::String(checkpoint.clone());
            }
            let input = Value::list(vec![Value::str(&serde_json::to_string(&args).unwrap())]);
            let (bytes, _) = vm
                .invoke_bytes("check", &input.to_bytes())
                .unwrap_or_else(|e| panic!("case {} ({}): {e:?}", replies.len(), args[1]));
            let result = Value::from_bytes(&bytes).unwrap();
            let raw = result.as_str().unwrap();
            let mut reply: Json = serde_json::from_str(raw).unwrap();
            checkpoint = reply["checkpoint"].take().as_str().unwrap().to_string();
            replies.push(raw.to_string());
        }
    }
    assert_eq!(vm.retire_replacements(), 0);
    fs::write(dir.join("actual.json"), format!("[{}]", replies.join(","))).unwrap();
}
