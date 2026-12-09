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

/// Matches worker.ts's `/^\d*\.?\d+$/` and rejects overflow to infinity.
fn valid_speed(value: &str) -> bool {
    let mut parts = value.split('.');
    let shape = match (parts.next(), parts.next(), parts.next()) {
        (Some(int), None, None) => !int.is_empty() && int.bytes().all(|b| b.is_ascii_digit()),
        (Some(int), Some(frac), None) => {
            !frac.is_empty()
                && int.bytes().all(|b| b.is_ascii_digit())
                && frac.bytes().all(|b| b.is_ascii_digit())
        }
        _ => false,
    };
    shape && value.parse::<f64>().is_ok_and(|v| v.is_finite() && v > 0.0)
}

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
        if flag == "--speed" && !valid_speed(value) {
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
