// The generic Windows plan viewer has no script provider. This product
// accepts only the plan and Ibex module linked into its own executable.
use exact_plan::{Plan, Value};
use exact_windows::{Answer, Calls, Script, Sources};

struct Renderer(Script);

impl Sources for Renderer {
    const NAMES: &'static [&'static str] = &["openui", "program"];
}

impl Calls for Renderer {
    fn call(&mut self, name: &str, args: &[Value], answer: Answer) {
        self.0.call(name, args, answer);
    }
}

fn main() -> Result<(), String> {
    let plan = Plan::decode(include_bytes!("openui.plan")).map_err(|e| format!("{e:?}"))?;
    let module = include_bytes!("openui.ibc").to_vec();
    let app = Renderer(Script::verified(&plan, module, &[])?);
    #[cfg(windows)]
    if !std::env::args().any(|arg| arg == "--test") {
        return exact_windows::run_with_calls(plan, app);
    }
    journey(plan, app)
}

fn journey(plan: Plan, app: Renderer) -> Result<(), String> {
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
    for id in ["demo-order", "order:pick", "order:save"] {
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
        // Drive the recording and the renderer's independent frame timer.
        for phase in 0..=120 {
            while display.host.unanswered() != 0 {
                events
                    .recv_timeout(Duration::from_secs(8))
                    .map_err(|e| e.to_string())?;
                display.dispatch(Tick, |f, _| Ok(f))?;
            }
            if display.host.find("streaming").is_none() {
                break;
            }
            if phase == 120 {
                return Err("reply did not finish in 2 seconds".into());
            }
            clock.set(clock.get() + 17.0);
            display.host.wake(clock.get())?;
            display.dispatch(Tick, |f, _| Ok(f))?;
        }
    }
    assert_eq!(display.host.text("event-1").as_deref(), Some("Save order"));
    println!(
        "Passed Windows headless OpenUI reply on {}",
        std::env::consts::OS
    );
    Ok(())
}
