// The generic Windows plan viewer has no script provider. This product
// accepts only the plan and Ibex module linked into its own executable.
use exact_plan::{Plan, Value};
use exact_windows::{Answer, Calls, Script, Sources};

struct Movie(Script);

impl Sources for Movie {
    const NAMES: &'static [&'static str] = &["movie", "pick", "reply"];
}

impl Calls for Movie {
    fn call(&mut self, name: &str, args: &[Value], answer: Answer) {
        self.0.call(name, args, answer);
    }
}

fn main() -> Result<(), String> {
    let plan = Plan::decode(include_bytes!("movie.plan")).map_err(|e| format!("{e:?}"))?;
    let module = include_bytes!("movie.ibc").to_vec();
    let app = Movie(Script::verified(&plan, module, &[])?);
    #[cfg(windows)]
    if !std::env::args().any(|arg| arg == "--test") {
        return exact_windows::run_with_calls(plan, app);
    }
    journey(plan, app)
}

fn journey(plan: Plan, app: Movie) -> Result<(), String> {
    use exact_windows::{Display, Input::*};
    use std::{cell::Cell, rc::Rc, sync::mpsc, time::Duration};
    let (wake, events) = mpsc::channel();
    let mut display = Display::with_calls(plan, app, (480, 900), 96, move || {
        let _ = wake.send(());
    })?;
    let clock = Rc::new(Cell::new(0.0));
    let now = clock.clone();
    display.host.lend_clock(Box::new(move || now.get()))?;
    display.dispatch(Expose, |frame, _| Ok(frame))?;
    for id in ["ask-space", "seat-B4", "seat-B5", "reserve", "confirm"] {
        let target = display
            .host
            .find(id)
            .ok_or_else(|| format!("missing {id}"))?;
        let controls = &display.host.presented().ok_or("no frame")?.controls;
        let rect = controls
            .iter()
            .find(|c| c.node == target)
            .ok_or_else(|| format!("no control for {id}"))?
            .rect;
        let (x, y) = (rect.x + 9, rect.y + 9);
        display.dispatch(Down(x, y), |f, _| Ok(f))?;
        display.dispatch(Up(x, y), |f, _| Ok(f))?;
        for phase in 0..4 {
            while display.host.unanswered() != 0 {
                events
                    .recv_timeout(Duration::from_secs(8))
                    .map_err(|e| e.to_string())?;
                display.dispatch(Tick, |f, _| Ok(f))?;
            }
            if id != "ask-space" || phase == 3 {
                break;
            }
            clock.set(clock.get() + 240.0);
            display.host.wake(clock.get())?;
            display.dispatch(Tick, |f, _| Ok(f))?;
        }
    }
    for (id, expected) in [
        ("stage", "Your demo ticket"),
        ("seats", "B4 B5"),
        ("price", "$48"),
    ] {
        assert_eq!(display.host.text(id).as_deref(), Some(expected), "{id}");
    }
    println!(
        "Passed Windows headless booking on {}",
        std::env::consts::OS
    );
    Ok(())
}
