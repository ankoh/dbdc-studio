//! The one command of the app, `host(op, args, onEvent)`.
//!
//! `op` names what the page asks for, `args` are its arguments, and `onEvent` is a Channel. An op that attaches events
//! (`*.attach`) keeps its Channel and pushes them over it. The ACL allows the command only to the main window on the
//! origins of the app (src/lib.rs), and the command checks the origin of the calling page once more.
//!
//! The ops are the ones of the Tauri host of DashQL that DBDC Studio needs so far: the info of the host, opening a link
//! in the browser, the color scheme of the window, the updates (macOS only) and the report of the startup smoke test.

use serde_json::{json, Value};
use tauri::ipc::Channel;
use tauri::{AppHandle, Manager, Runtime, Webview};

use crate::smoke;

/// What the command needs from the app
pub struct HostState {
    /// The origins whose pages may call the host, the loopback origin and, in development, Vite
    pub origins: Vec<String>,
    /// Set when the app runs as the startup smoke test
    pub smoke: Option<smoke::SmokeTest>,
}

/// The origin of a URL as the page sees it, `https://127.0.0.1:43170`
pub fn origin_of(url: &tauri::Url) -> String {
    url.origin().ascii_serialization()
}

/// The string argument at `index`
fn string_arg(args: &Value, index: usize) -> Result<String, String> {
    args.get(index).and_then(Value::as_str).map(str::to_string).ok_or_else(|| format!("argument {index} is no string"))
}

/// Run blocking work off the threads of the async runtime
#[cfg(desktop)]
async fn blocking<T: Send + 'static>(work: impl FnOnce() -> Result<T, String> + Send + 'static) -> Result<T, String> {
    tauri::async_runtime::spawn_blocking(work).await.map_err(|e| e.to_string())?
}

#[tauri::command]
pub async fn host<R: Runtime>(
    app: AppHandle<R>,
    webview: Webview<R>,
    op: String,
    args: Value,
    on_event: Channel<Value>,
) -> Result<Value, String> {
    let state = app.state::<HostState>();
    let url = webview.url().map_err(|e| e.to_string())?;
    let origin = origin_of(&url);
    if webview.label() != crate::MAIN_WINDOW || !state.origins.contains(&origin) {
        return Err(format!("the host doesn't answer {origin}"));
    }
    // Only the updates push events so far
    #[cfg(not(desktop))]
    let _ = on_event;
    match op.as_str() {
        "host.info" => Ok(json!({
            "host": "tauri",
            "platform": std::env::consts::OS,
            "arch": std::env::consts::ARCH,
            "version": app.package_info().version.to_string(),
        })),
        "openExternal" => {
            let url = string_arg(&args, 0)?;
            let parsed = tauri::Url::parse(&url).map_err(|_| "Rejected external URL request")?;
            if parsed.scheme() != "https" {
                return Err("Rejected external URL request".into());
            }
            #[cfg(not(target_os = "ios"))]
            crate::system::open_url(parsed.as_str())?;
            // UIApplication answers on the main thread only
            #[cfg(target_os = "ios")]
            app.run_on_main_thread(move || {
                if let Err(error) = crate::system::open_url(parsed.as_str()) {
                    eprintln!("[dbdc-studio] {error}");
                }
            })
            .map_err(|e| e.to_string())?;
            Ok(Value::Null)
        }
        "setColorScheme" => {
            let theme = match string_arg(&args, 0)?.as_str() {
                "light" => Some(tauri::Theme::Light),
                "dark" => Some(tauri::Theme::Dark),
                "system" => None,
                _ => return Err("Rejected color scheme request".into()),
            };
            if let Some(window) = app.get_webview_window(crate::MAIN_WINDOW) {
                crate::set_color_scheme(&window, theme).map_err(|e| e.to_string())?;
            }
            Ok(Value::Null)
        }
        // The updates of the app, src/updates.rs. iOS has none, TestFlight and the App Store update it
        #[cfg(desktop)]
        "updates.attach" => {
            let updates = app.state::<crate::updates::Updates>();
            updates.attach(Box::new(move |event| {
                let _ = on_event.send(event);
            }));
            Ok(updates.status().to_json())
        }
        #[cfg(desktop)]
        "updates.getStatus" => Ok(app.state::<crate::updates::Updates>().status().to_json()),
        #[cfg(desktop)]
        "updates.check" => Ok(app.state::<crate::updates::Updates>().check(&app).await.to_json()),
        #[cfg(desktop)]
        "updates.download" => {
            let channel = crate::updates::UpdateChannel::parse(&string_arg(&args, 0)?)?;
            app.state::<crate::updates::Updates>().download(&app, channel).await?;
            Ok(Value::Null)
        }
        // The bundle is swapped, the app starts again
        #[cfg(desktop)]
        "updates.install" => {
            let updates = app.state::<crate::updates::Updates>();
            if !updates.enabled() {
                return Err("Updates are unavailable".into());
            }
            if !matches!(updates.status(), crate::updates::Status::Downloaded { .. }) {
                return Err("No downloaded update is ready".into());
            }
            let handle = app.clone();
            let installed = blocking(move || handle.state::<crate::updates::Updates>().install_downloaded()).await?;
            if !installed {
                return Err("No downloaded update is ready".into());
            }
            if updates.restarts() {
                app.request_restart();
            }
            Ok(Value::Null)
        }
        "startup.report" => match &state.smoke {
            Some(test) => {
                test.report(&app, args);
                Ok(Value::Null)
            }
            None => Err("the app runs no startup test".into()),
        },
        _ => Err(format!("unknown op {op}")),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn origins_are_scheme_host_and_port() {
        let origin = |url: &str| origin_of(&url.parse().unwrap());
        assert_eq!(origin("https://127.0.0.1:43170/index.html?a=1"), crate::server::origin());
        assert_eq!(origin("https://127.0.0.1:43170"), crate::server::origin());
        assert_ne!(origin("https://localhost:43170/"), crate::server::origin());
        assert_ne!(origin("http://127.0.0.1:43170/"), crate::server::origin());
        assert_eq!(origin("http://localhost:9103/"), "http://localhost:9103");
        assert_eq!(origin("about:blank"), "null");
    }

    #[test]
    fn string_arguments() {
        let args = json!(["a", 1]);
        assert_eq!(string_arg(&args, 0), Ok("a".into()));
        assert!(string_arg(&args, 1).is_err());
        assert!(string_arg(&args, 2).is_err());
    }
}
