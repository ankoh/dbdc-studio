//! The startup smoke test, `--smoke-test`: the app starts as it always does, waits until the page has started, and
//! exits with 0 when it is ready (`//packages/dbdc-studio-native:startup_smoke_test`).
//!
//! An initialization script waits until the checks of the startup (packages/dbdc-studio-app/src/app/startup_status.tsx),
//! `[data-testid="core-check"]` and `[data-testid="hyperdb-check"]`, leave `data-status="pending"`, and reports them with
//! the op `startup.report` of the host. The app prints `__DBDC_STUDIO_STARTUP__ {json}`, with what the trust hook decided
//! and what the server served, and exits. Without a report the test fails after `TIMEOUT`.
//!
//! With `--smoke-reloads=<n>` the app loads the page again after each report, n times, in a new web view (`reload` of
//! src/lib.rs), and prints every report. It exits after the last one or the first that failed.

use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::Arc;
use std::time::Duration;

use serde_json::{json, Value};
use tauri::{AppHandle, Runtime};

use crate::server::{origin, ServerStats};
use crate::trust;

/// The longest the page may take to start
pub const TIMEOUT: Duration = Duration::from_secs(120);

/// The checks of the startup of the app that have to report `ok`
pub const CHECKS: [&str; 2] = ["core-check", "hyperdb-check"];

/// The script that reports the startup of the page. It runs at the start of every document and does nothing in
/// frames, on `about:blank` and on other origins
pub fn script(origin: &str) -> String {
    format!(
        r#"(() => {{
    if (window !== window.top || location.origin !== {origin:?}) return;
    const deadline = Date.now() + {timeout};
    const checks = {checks};
    // The errors of the page go into the report, the app has no other way to show them
    const errors = [];
    const record = (kind, value) => {{
        if (errors.length < 50) errors.push(kind + ": " + String(value && value.stack ? value.stack : value).slice(0, 2000));
    }};
    for (const level of ["error", "warn"]) {{
        const original = console[level].bind(console);
        console[level] = (...args) => {{ record(level, args.map(String).join(" ")); original(...args); }};
    }}
    addEventListener("error", (event) => record("error event", event.error ?? event.message));
    addEventListener("unhandledrejection", (event) => record("unhandled rejection", event.reason));
    const report = (args) => {{
        const internals = window.__TAURI_INTERNALS__;
        const channel = "__CHANNEL__:" + internals.transformCallback(() => {{}});
        internals.invoke("host", {{ op: "startup.report", args, onEvent: channel }}).catch((error) => {{
            console.error("startup.report failed", error);
        }});
    }};
    const statusOf = (id) => document.querySelector('[data-testid="' + id + '"]')?.getAttribute("data-status") ?? null;
    const poll = () => {{
        const statuses = Object.fromEntries(checks.map((id) => [id, statusOf(id)]));
        const done = checks.every((id) => statuses[id] !== null && statuses[id] !== "pending");
        if (done || Date.now() >= deadline) {{
            const ok = checks.every((id) => statuses[id] === "ok");
            report({{
                status: ok ? "ready" : done ? "failed" : "timeout",
                checks: statuses,
                crossOriginIsolated: globalThis.crossOriginIsolated === true,
                origin: location.origin,
                errors,
                text: ok ? undefined : (document.body?.innerText ?? "").slice(0, 3000),
            }});
        }} else {{
            setTimeout(poll, 100);
        }}
    }};
    poll();
}})();"#,
        timeout = TIMEOUT.as_millis(),
        checks = serde_json::json!(CHECKS),
    )
}

/// Did the page start as it must? Both checks ok, isolated, on the origin of the app
pub fn passed(report: &Value) -> bool {
    report.get("status").and_then(Value::as_str) == Some("ready")
        && CHECKS.iter().all(|id| report.pointer(&format!("/checks/{id}")).and_then(Value::as_str) == Some("ok"))
        && report.get("crossOriginIsolated").and_then(Value::as_bool) == Some(true)
        && report.get("origin").and_then(Value::as_str) == Some(origin())
}

/// The smoke test of a launch
pub struct SmokeTest {
    server: Arc<ServerStats>,
    /// The test has its result, later reports don't count
    reported: Arc<AtomicBool>,
    /// The reports so far
    loads: AtomicUsize,
    /// The loads after the first one
    reloads: usize,
    /// Exit after the report, false for the tests of the pin
    exit: bool,
}

impl SmokeTest {
    /// Start the clock: without the last report the app exits with 1 after `TIMEOUT` per load
    pub fn start(server: Arc<ServerStats>, exit: bool, reloads: usize) -> SmokeTest {
        let reported = Arc::new(AtomicBool::new(false));
        let test =
            SmokeTest { server: server.clone(), reported: reported.clone(), loads: AtomicUsize::new(0), reloads, exit };
        let loads = u32::try_from(reloads + 1).unwrap_or(u32::MAX);
        std::thread::spawn(move || {
            std::thread::sleep(TIMEOUT.saturating_mul(loads) + Duration::from_secs(10));
            if !reported.swap(true, Ordering::SeqCst) {
                print_result(&json!({ "status": "no report" }), &server, false, None);
                std::process::exit(1);
            }
        });
        test
    }

    /// The page reported its startup: print it, then load the page again or exit. Without reloads only the first
    /// report counts, the page reports again after a reload
    pub fn report<R: Runtime>(&self, app: &AppHandle<R>, report: Value) {
        if self.reported.load(Ordering::SeqCst) {
            return;
        }
        let load = self.loads.fetch_add(1, Ordering::SeqCst);
        let passed = passed(&report);
        let last = !passed || load >= self.reloads;
        if last && self.reported.swap(true, Ordering::SeqCst) {
            return;
        }
        let mut page = report;
        if let (true, Some(fields)) = (self.reloads > 0, page.as_object_mut()) {
            fields.insert("load".into(), json!(load));
        }
        print_result(&page, &self.server, passed, Some(app.package_info().version.to_string()));
        if !last {
            if let Err(error) = crate::reload(app) {
                eprintln!("[dbdc-studio] the smoke test can't load the page again: {error}");
                self.reported.store(true, Ordering::SeqCst);
                if self.exit {
                    app.exit(1);
                }
            }
        } else if self.exit {
            app.exit(if passed { 0 } else { 1 });
        }
    }

    /// The app exits, a window closed or the system quit it: without a report that's a failure
    pub fn exiting(&self) {
        if self.exit && !self.reported.swap(true, Ordering::SeqCst) {
            print_result(&json!({ "status": "exited before a report" }), &self.server, false, None);
            std::process::exit(1);
        }
    }
}

/// The report with the version of the app, the one of its bundle (src/system.rs)
fn print_result(report: &Value, server: &ServerStats, passed: bool, version: Option<String>) {
    let output = json!({
        "passed": passed,
        "version": version,
        "page": report,
        "trust": trust::STATS.to_json(),
        "server": server.to_json(),
    });
    println!("__DBDC_STUDIO_STARTUP__ {output}");
}

#[cfg(test)]
mod tests {
    use super::*;

    fn ready() -> Value {
        json!({
            "status": "ready",
            "checks": { "core-check": "ok", "hyperdb-check": "ok" },
            "crossOriginIsolated": true,
            "origin": origin(),
        })
    }

    #[test]
    fn passes_a_ready_page() {
        assert!(passed(&ready()));
    }

    #[test]
    fn fails_everything_else() {
        for (pointer, value) in [
            ("/status", json!("failed")),
            ("/checks/core-check", json!("failed")),
            ("/checks/hyperdb-check", json!("pending")),
            ("/crossOriginIsolated", json!(false)),
            ("/origin", json!("http://localhost:9103")),
        ] {
            let mut report = ready();
            *report.pointer_mut(pointer).unwrap() = value;
            assert!(!passed(&report), "{pointer}");
        }
        assert!(!passed(&json!({ "status": "timeout" })));
    }

    #[test]
    fn the_script_names_the_origin() {
        let script = script(origin());
        assert!(script.contains("\"https://127.0.0.1:43170\""));
        assert!(script.contains("hyperdb-check"));
        assert!(script.contains("startup.report"));
    }
}
