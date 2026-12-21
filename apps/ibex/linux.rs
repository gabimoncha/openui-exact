// Exercise the actual Linux CPU presenter and worker, including mutations.
// The GTK shell and the platform's input services still require Linux.
use exact_linux::{worker::Worker, Host};
use exact_plan::Plan;
use std::{cell::Cell, rc::Rc, sync::mpsc, time::Duration};

fn main() -> Result<(), String> {
    let plan = Plan::decode(include_bytes!("openui.plan")).map_err(|e| format!("{e:?}"))?;
    let module = include_bytes!("openui.ibc").to_vec();
    let worker = Worker::verified(&plan, module, &[])?;
    let mut host = Host::boot(plan, "/", worker, (), (640, 960))?;
    let (wake, ready) = mpsc::channel();
    host.wake_with(Box::new(move || {
        let _ = wake.send(());
    }));
    let clock = Rc::new(Cell::new(0.0));
    let now = clock.clone();
    host.lend_clock(Box::new(move || now.get()))?;
    host.frame()?;
    for id in ["demo-rename", "rename:useDefault", "rename:clear"] {
        host.press(host.find(id).ok_or_else(|| format!("missing {id}"))?)?;
        // Drive the recording and the renderer's independent frame timer.
        for phase in 0..=120 {
            while host.unanswered() != 0 {
                ready
                    .recv_timeout(Duration::from_secs(8))
                    .map_err(|e| e.to_string())?;
                host.settle()?;
            }
            host.frame()?;
            if host.find("streaming").is_none() {
                break;
            }
            if phase == 120 {
                return Err("reply did not finish in 2 seconds".into());
            }
            clock.set(clock.get() + 17.0);
            host.wake(clock.get())?;
        }
        let field = host
            .find("rename:nameField")
            .ok_or("missing project name field")?;
        assert_eq!(
            host.field_text(field),
            if id == "rename:useDefault" {
                "Atlas"
            } else {
                ""
            }
        );
    }
    println!(
        "Passed Linux headless field actions on {}",
        std::env::consts::OS
    );
    Ok(())
}
