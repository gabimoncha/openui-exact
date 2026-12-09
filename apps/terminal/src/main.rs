//! `openui-terminal [/<recording> | --scenario <recording>] [--speed <n>]
//! [--print | --json] [--drive op …]`: one recorded OpenUI Lang reply,
//! streamed into this terminal by Exact's terminal host (LLP 1101).
//!
//! The terminal entry (`terminal.contract`) is compiled into the binary.
//! Its two sources, `openuiView` and `openuiAct`, are answered by
//! [`worker::Worker`], which runs the openui-exact bridge in Bun.

mod worker;

use std::process::ExitCode;

const PLAN: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/terminal.plan"));

/// Exact reads `--scenario` and `--speed` as any query flag, which takes the
/// next word whatever it is: check them first, so `--speed --json` is an
/// error, not the speed "--json".
fn check(args: &[String]) -> Result<(), String> {
    let mut words = args
        .iter()
        .take_while(|a| !matches!(String::as_str(a), "--drive" | "--"));
    while let Some(word) = words.next() {
        let (flag, value) = match word.split_once('=') {
            Some((flag, value)) => (flag, Some(value)),
            None => (word.as_str(), None),
        };
        if flag != "--scenario" && flag != "--speed" {
            continue;
        }
        let value = match value {
            Some(value) => value,
            None => words.next().map_or("", String::as_str),
        };
        if value.is_empty() || value.starts_with('-') {
            return Err(format!("{flag} needs a value"));
        }
        // A decimal number above 0, as worker.ts checks it: no "inf" or "1e3".
        let decimal = value.chars().all(|c| c.is_ascii_digit() || c == '.')
            && value.parse::<f64>().is_ok_and(|v| v > 0.0);
        if flag == "--speed" && !decimal {
            return Err(format!("--speed takes a number above 0, not {value:?}"));
        }
    }
    Ok(())
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    if let Err(why) = check(&args) {
        eprintln!("openui-terminal: {why}");
        return ExitCode::from(2);
    }
    let code = exact_terminal::cli::run_embedded(
        args,
        || worker::Worker::new(PLAN),
        PLAN,
        // The alternate screen: a reply's controls change after its stream
        // ends, and inline mode sends settled rows to scrollback once.
        exact_terminal::host::Mode::Fullscreen,
    );
    // The screen showed why; the exit status says it too.
    if let Some(why) = worker::FAILED.get() {
        eprintln!("openui-terminal: {why}");
        return ExitCode::FAILURE;
    }
    code
}
