//! `openui-terminal [/<recording> | --scenario <recording>] [--speed <n>]
//! [--print | --json] [--drive op …]`: one recorded OpenUI Lang reply,
//! streamed into this terminal by Exact's terminal host (LLP 1101).
//!
//! The terminal entry (`terminal.contract`) is compiled into the binary.
//! Its two sources, `openuiView` and `openuiAct`, are answered by
//! [`worker::Worker`], which runs the openui-exact bridge in Bun.

mod worker;

const PLAN: &[u8] = include_bytes!(concat!(env!("OUT_DIR"), "/terminal.plan"));

fn main() -> std::process::ExitCode {
    let args = std::env::args().skip(1).collect();
    exact_terminal::cli::run_embedded(
        args,
        || worker::Worker::new(PLAN),
        PLAN,
        // The alternate screen: a reply's controls change after its stream
        // ends, and inline mode sends settled rows to scrollback once.
        exact_terminal::host::Mode::Fullscreen,
    )
}
