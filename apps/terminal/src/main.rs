//! `openui-terminal [/<recording> | --scenario <recording>] [--speed <n>]
//! [--print | --json] [--drive op …] | --list | --help`: one recorded OpenUI Lang reply,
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

const USAGE: &str = "\
openui-terminal: plays one recorded OpenUI Lang reply in this terminal.

usage: openui-terminal [/<recording> | --scenario <recording>] [--speed <n>]
                       [--print | --json] [--drive op …]

  /<recording>, --scenario <recording>
                  the recording to play (`order` by default; see --list)
  --speed <n>     play it <n> times as fast (a number above 0)
  --print         print the settled reply once and exit
  --json          print the settled state as JSON and exit
  --drive op …    run Exact's agent operations headless (`until`, `key`, `tap`, `print`, …)
  --list          list the recordings and exit
  -h, --help      show this help and exit

keys: Tab and Shift+Tab move between controls, Enter or Space presses one,
Page Down, Page Up, Space and the wheel scroll the reply, Escape leaves a
control, Ctrl+C quits.
";

/// The recordings in `fixtures/streams/`, by name, sorted.
fn recordings() -> std::io::Result<Vec<String>> {
    let dir = concat!(env!("CARGO_MANIFEST_DIR"), "/../../fixtures/streams");
    let mut names: Vec<String> = std::fs::read_dir(dir)?
        .filter_map(Result::ok)
        .filter_map(|entry| {
            entry
                .file_name()
                .to_str()?
                .strip_suffix(".jsonl")
                .map(str::to_owned)
        })
        .collect();
    names.sort();
    Ok(names)
}

fn main() -> ExitCode {
    let args: Vec<String> = std::env::args().skip(1).collect();
    // Before `--drive`, whose operations are words of their own.
    let own = args
        .iter()
        .take_while(|a| !matches!(String::as_str(a), "--drive" | "--"));
    for word in own {
        match word.as_str() {
            "-h" | "--help" => {
                print!("{USAGE}");
                return ExitCode::SUCCESS;
            }
            "--list" => {
                return match recordings() {
                    Ok(names) => {
                        for name in names {
                            println!("{name}");
                        }
                        ExitCode::SUCCESS
                    }
                    Err(why) => {
                        eprintln!("openui-terminal: cannot list fixtures/streams: {why}");
                        ExitCode::FAILURE
                    }
                };
            }
            _ => {}
        }
    }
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
