//! The native host of DBDC Studio for macOS and iOS, a trimmed copy of the Tauri host of DashQL
//! (packages/dashql-tauri).
//!
//! The app serves its bundle from `https://127.0.0.1:43170` (DBDC Studio Dev from 43171, src/edition.rs) with a
//! certificate made at this launch, pins that certificate in the web view, and answers the page through one command,
//! `host`. The custom scheme of Tauri is no option: WKWebView exposes no `SharedArrayBuffer` to it, and the embedded
//! Hyper needs one (../dashql/docs/design/tauri_origin.md). The start goes:
//!
//! 1. bind the port, before any window: a taken port ends the start (the storage of the app is keyed by the origin,
//!    another port would be another, empty app);
//! 2. make the certificate and pin it, serve the bundle;
//! 3. allow `host` to the origin, as a capability added at run time;
//! 4. open the window on `about:blank`, hook the trust of the web view, then load the origin.
//!
//! iOS runs the same start. An iOS app must not quit itself, so a start that fails shows why in a window of its own
//! (src/start_error.rs), and it has no updates of its own: TestFlight and the App Store update it.

pub mod edition;
pub mod host;
pub mod server;
pub mod smoke;
pub mod start_error;
pub mod system;
pub mod trust;
#[cfg(desktop)]
pub mod updates;

use std::path::PathBuf;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;

use tauri::{AppHandle, Manager, Runtime, WebviewUrl, WebviewWindowBuilder};

/// The label of the one window, the capability names it
pub const MAIN_WINDOW: &str = "main";

/// The origin of the Vite server of `pnpm dev`, allowed to call the host only in development builds
#[cfg(feature = "dev_origin")]
pub const DEV_ORIGIN: &str = "http://localhost:9103";

/// The WebKit data store of the smoke test, emptied before each of its launches. The launches of the user keep the
/// default store
const TEST_STORE: [u8; 16] = *b"dbdc-studio-test";

/// The page backgrounds of the light and the dark color scheme, the ones of packages/dbdc-studio-app/src/app.css
const WINDOW_BACKGROUND_LIGHT: tauri::window::Color = tauri::window::Color(0xf7, 0xf7, 0xf8, 0xff);
const WINDOW_BACKGROUND_DARK: tauri::window::Color = tauri::window::Color(0x16, 0x17, 0x1a, 0xff);

/// The arguments of a launch
#[derive(Debug, Default)]
pub struct Options {
    /// The folder of the bundle, `--renderer=<dir>`; the resources of the app otherwise
    pub renderer: Option<PathBuf>,
    /// `--smoke-test`: report the startup of the page and exit, see src/smoke.rs
    pub smoke_test: bool,
    /// `--smoke-reloads=<n>`: the smoke test loads the page again n times, each in a new web view (`reload`)
    pub smoke_reloads: usize,
    /// `--dev-server=<url>`: load the page from Vite instead of the bundle (development builds)
    pub dev_server: Option<String>,
}

impl Options {
    /// The options from the arguments of the process. Unknown arguments are ignored, macOS passes some of its own
    pub fn parse(args: impl Iterator<Item = String>) -> Result<Options, String> {
        let mut options = Options::default();
        for arg in args {
            if let Some(dir) = arg.strip_prefix("--renderer=") {
                options.renderer = Some(PathBuf::from(dir));
            } else if arg == "--smoke-test" {
                options.smoke_test = true;
            } else if let Some(count) = arg.strip_prefix("--smoke-reloads=") {
                options.smoke_reloads = count.parse().map_err(|_| format!("--smoke-reloads takes a count: {count}"))?;
            } else if let Some(url) = arg.strip_prefix("--dev-server=") {
                if !cfg!(feature = "dev_origin") {
                    return Err("--dev-server needs a development build".into());
                }
                options.dev_server = Some(url.to_string());
            }
        }
        Ok(options)
    }
}

/// The origins that may call `host`
fn host_origins() -> Vec<String> {
    let origins = vec![server::origin().to_string()];
    #[cfg(feature = "dev_origin")]
    let origins = {
        let mut origins = origins;
        origins.push(DEV_ORIGIN.to_string());
        origins
    };
    origins
}

/// May the main window navigate to `url`? The origins of the app and the empty page it starts on
fn may_navigate(url: &tauri::Url, origins: &[String]) -> bool {
    url.as_str() == "about:blank" || origins.iter().any(|origin| *origin == host::origin_of(url))
}

/// End a start that can't go on before the app runs. macOS prints why and exits; an iOS app must not quit, it shows
/// why in a window (src/start_error.rs)
fn fail_start(message: &str, code: i32) -> ! {
    eprintln!("[dbdc-studio] {message}");
    #[cfg(target_os = "ios")]
    {
        let _ = code;
        start_error::run(message)
    }
    #[cfg(not(target_os = "ios"))]
    std::process::exit(code)
}

/// End a start that can't go on while the app runs: as `fail_start`, iOS replaces the page with the reason
fn fail_running<R: Runtime>(app: &AppHandle<R>, message: &str, code: i32) {
    #[cfg(target_os = "ios")]
    {
        eprintln!("[dbdc-studio] {message}");
        let _ = code;
        start_error::show(app, message);
    }
    #[cfg(not(target_os = "ios"))]
    {
        let _ = app;
        fail_start(message, code)
    }
}

/// The resources of the app. On iOS the bundle is flat, the resources lie beside the binary, and Tauri doesn't know
/// the folder
fn resource_dir<R: Runtime>(app: &tauri::App<R>) -> Result<PathBuf, Box<dyn std::error::Error>> {
    #[cfg(target_os = "ios")]
    {
        let _ = app;
        let binary = std::env::current_exe()?;
        Ok(binary.parent().ok_or("the app has no bundle")?.to_path_buf())
    }
    #[cfg(not(target_os = "ios"))]
    {
        Ok(app.path().resource_dir()?)
    }
}

/// The context of the app, from tauri.conf.json
fn context() -> tauri::Context {
    tauri::generate_context!()
}

/// Load the page again in a new web view: the main window goes, and opens again once it is gone (`Destroyed` in
/// `run`)
pub fn reload<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    let window = app.try_state::<Window>().ok_or("the app has no window")?;
    let main = app.get_webview_window(MAIN_WINDOW).ok_or("the app has no window")?;
    window.reloading.store(true, Ordering::SeqCst);
    if let Err(error) = main.destroy() {
        window.reloading.store(false, Ordering::SeqCst);
        return Err(error.to_string());
    }
    Ok(())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let options = match Options::parse(std::env::args().skip(1)) {
        Ok(options) => options,
        Err(error) => fail_start(&error, 2),
    };
    let name = edition::Edition::current().name();

    // 1. The port of the edition, before anything else
    let listener = match server::bind(server::port()) {
        Ok(listener) => listener,
        Err(error) => fail_start(&start_error::port_bind_message(edition::Edition::current(), &error), 3),
    };
    // 2. The certificate of this launch and its pin
    let certificate = match server::Certificate::generate() {
        Ok(certificate) => certificate,
        Err(error) => fail_start(&format!("{name} can't make its certificate: {error}"), 1),
    };
    if let Err(error) = trust::set_pin(certificate.sha256) {
        fail_start(&error, 1);
    }
    let tls = match certificate.tls_config() {
        Ok(tls) => tls,
        Err(error) => fail_start(&format!("{name} can't configure TLS: {error}"), 1),
    };

    // The bare binary of Bazel looks for no updates, unless DBDC_STUDIO_ENABLE_DEV_UPDATES is set
    #[cfg(desktop)]
    let packaged = system::bundle_version().is_some() || std::env::var_os("DBDC_STUDIO_ENABLE_DEV_UPDATES").is_some();
    #[cfg(desktop)]
    let update_source = updates::Source::release().filter(|_| packaged);

    let origins = host_origins();
    let start_url = options.dev_server.clone().unwrap_or_else(|| format!("{}/", server::origin()));

    let builder = tauri::Builder::default().invoke_handler(tauri::generate_handler![host::host]);
    // The plugin is called from Rust only: no capability grants its commands to the page, src/updates.rs
    #[cfg(desktop)]
    let builder = builder.plugin(tauri_plugin_updater::Builder::new().build());
    #[cfg(desktop)]
    let plugin_source = update_source.clone();
    let builder = builder.setup(move |app| {
        // A failure of the start ends it on macOS, iOS shows it in place of the page
        let started = (|| -> Result<(), Box<dyn std::error::Error>> {
            let renderer = match &options.renderer {
                Some(renderer) => renderer.clone(),
                None => resource_dir(app)?.join("renderer"),
            };
            if !renderer.join("index.html").is_file() {
                return Err(format!("{name} has no bundle at {}", renderer.display()).into());
            }
            let (server, _thread) = server::serve(listener, tls, renderer)?;

            // 3. `host` for the main window on the origins of the app, nothing else, see build.rs
            let capability = serde_json::json!({
                "identifier": "loopback",
                "windows": [MAIN_WINDOW],
                "remote": { "urls": origins },
                "permissions": ["allow-host"],
            });
            app.add_capability(capability.to_string())?;

            let smoke =
                options.smoke_test.then(|| smoke::SmokeTest::start(server.stats.clone(), true, options.smoke_reloads));
            app.manage(host::HostState { origins: origins.clone(), smoke });
            #[cfg(desktop)]
            {
                let updates = updates::Updates::new(update_source, &app.package_info().version.to_string());
                // A launch of the user looks once at its start
                let check = updates.enabled() && !options.smoke_test;
                app.manage(updates);
                if check {
                    let handle = app.handle().clone();
                    tauri::async_runtime::spawn(async move {
                        handle.state::<updates::Updates>().check(&handle).await;
                    });
                }
            }

            // 4. The window, empty until the trust of its web view is hooked. The smoke test runs on a store of its
            // own, emptied first, never on the one of the user
            let window = Window {
                origins: origins.clone(),
                start_url: start_url.clone(),
                smoke_test: options.smoke_test,
                reloading: Arc::new(AtomicBool::new(false)),
            };
            app.manage(window.clone());
            if window.smoke_test {
                let handle = app.handle().clone();
                tauri::async_runtime::spawn(async move {
                    // Runs before the removal, the main thread runs its tasks in order
                    if let Err(error) = handle.run_on_main_thread(initialize_webkit) {
                        fail_running(&handle, &format!("{name} can't initialize WebKit: {error}"), 1);
                        return;
                    }
                    if let Err(error) = handle.remove_data_store(TEST_STORE).await {
                        // A store that was never made can't be removed either
                        eprintln!("[dbdc-studio] the store of the tests was not removed: {error}");
                    }
                    if let Err(error) = window.open(&handle) {
                        fail_running(&handle, &format!("{name} can't open its window: {error}"), 1);
                    }
                });
            } else {
                window.open(app.handle())?;
            }
            Ok(())
        })();
        if let Err(error) = started {
            fail_running(app.handle(), &format!("{name} can't start: {error}"), 1);
        }
        Ok(())
    });
    let mut context = context();
    // The binary doesn't know its version, the bundle does: the package script writes it into the Info.plist, so a
    // new version builds no new binary. The bare binary of Bazel stays 0.0.0
    if let Some(version) = system::bundle_version() {
        match version.parse() {
            Ok(version) => context.package_info_mut().version = version,
            Err(error) => fail_start(&format!("{name} has an invalid version {version}: {error}"), 1),
        }
    }
    // The key of the updates is a constant of the build and the feed comes per check
    #[cfg(desktop)]
    context.config_mut().plugins.0.insert("updater".into(), updates::plugin_config(plugin_source.as_ref(), false));
    let app = match builder.build(context) {
        Ok(app) => app,
        Err(error) => fail_start(&format!("{name} failed: {error}"), 1),
    };
    app.run(|app, event| match event {
        // On macOS the app outlives its window, like other apps of the Mac: a click on the Dock opens it again. An iOS
        // app never quits itself, its window goes only for a reload. An exit with a code, app.exit(), still ends it
        #[cfg(any(target_os = "macos", target_os = "ios"))]
        tauri::RunEvent::ExitRequested { code: None, api, .. } => {
            api.prevent_exit();
        }
        // The page loads again in a new web view, `reload`
        tauri::RunEvent::WindowEvent { event: tauri::WindowEvent::Destroyed, label, .. }
            if label == MAIN_WINDOW
                && app.try_state::<Window>().is_some_and(|window| window.reloading.swap(false, Ordering::SeqCst)) =>
        {
            reopen(app);
        }
        #[cfg(target_os = "macos")]
        tauri::RunEvent::Reopen { .. } => reopen(app),
        tauri::RunEvent::Exit => {
            if let Some(test) = app.try_state::<host::HostState>().as_ref().and_then(|state| state.smoke.as_ref()) {
                test.exiting();
            }
        }
        _ => {}
    });
}

/// Open the main window again after it closed: the Dock, a reload
pub fn reopen<R: Runtime>(app: &AppHandle<R>) {
    if app.get_webview_window(MAIN_WINDOW).is_some() {
        return;
    }
    let Some(window) = app.try_state::<Window>() else { return };
    if let Err(error) = window.open(app) {
        eprintln!("[dbdc-studio] can't open the window again: {error}");
    }
}

/// Follow the color scheme of the page in the window: its controls and its background while it loads. None follows
/// the system
pub fn set_color_scheme<R: Runtime>(
    window: &tauri::WebviewWindow<R>,
    theme: Option<tauri::Theme>,
) -> tauri::Result<()> {
    window.set_theme(theme)?;
    let dark = window.theme().map(|theme| theme == tauri::Theme::Dark).unwrap_or(false);
    window.set_background_color(Some(if dark { WINDOW_BACKGROUND_DARK } else { WINDOW_BACKGROUND_LIGHT }))
}

/// Initialize WebKit before the first web view. WebKit's removal of a data store answers on its main run loop, and
/// segfaults while that run loop doesn't exist, before WebKit is initialized. A process pool initializes it
fn initialize_webkit() {
    #[cfg(target_vendor = "apple")]
    {
        use objc2::rc::Retained;
        use objc2::runtime::AnyObject;
        // SAFETY: WKProcessPool's +new has no arguments and returns a retained object, run on the main thread
        let pool: Option<Retained<AnyObject>> = unsafe { objc2::msg_send![objc2::class!(WKProcessPool), new] };
        drop(pool);
    }
}

/// The window of the app and how it loads
#[derive(Clone)]
struct Window {
    origins: Vec<String>,
    start_url: String,
    smoke_test: bool,
    /// The main window goes for a reload and opens again, `reload`
    reloading: Arc<AtomicBool>,
}

impl Window {
    /// Open the window on `about:blank`, hook the trust of its web view, then load the app
    fn open<R: Runtime>(&self, app: &AppHandle<R>) -> Result<(), Box<dyn std::error::Error>> {
        let navigation_origins = self.origins.clone();
        let mut window = WebviewWindowBuilder::new(app, MAIN_WINDOW, WebviewUrl::External("about:blank".parse()?))
            .on_navigation(move |url| may_navigate(url, &navigation_origins))
            .on_new_window(|_, _| tauri::webview::NewWindowResponse::Deny);
        // An iOS window fills the screen and has no title
        #[cfg(desktop)]
        {
            window = window
                .title(edition::Edition::current().name())
                .inner_size(1280.0, 860.0)
                .background_color(WINDOW_BACKGROUND_LIGHT);
        }
        // Not `incognito`: WebKit's non-persistent store fails OPFS, and the embedded Hyper keeps its files there
        if self.smoke_test {
            window = window.data_store_identifier(TEST_STORE).initialization_script(smoke::script(server::origin()));
        }
        let window = window.build()?;

        let navigate = window.clone();
        let (report_hook, start_url) = (self.smoke_test, self.start_url.clone());
        window.with_webview(move |webview| {
            #[cfg(target_vendor = "apple")]
            // SAFETY: wry's PlatformWebview::inner is the WKWebView, and with_webview runs on the main thread
            match unsafe { trust::install(webview.inner()) } {
                Ok(installed) => {
                    if report_hook {
                        println!("__DBDC_STUDIO_TRUST__ {{\"hooked\":{:?}}}", installed.delegate_class);
                    }
                }
                Err(error) => {
                    let name = edition::Edition::current().name();
                    fail_running(navigate.app_handle(), &format!("{name} can't pin its certificate: {error}"), 1);
                    return;
                }
            }
            let _ = (webview, report_hook);
            let loaded = start_url
                .parse()
                .map_err(|error| format!("{error}"))
                .and_then(|url| navigate.navigate(url).map_err(|error| error.to_string()));
            if let Err(error) = loaded {
                let name = edition::Edition::current().name();
                fail_running(navigate.app_handle(), &format!("{name} can't load {start_url}: {error}"), 1);
            }
        })?;
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn parse(args: &[&str]) -> Result<Options, String> {
        Options::parse(args.iter().map(|s| s.to_string()))
    }

    #[test]
    fn parses_the_arguments() {
        let options = parse(&["--renderer=/a/b", "--smoke-test", "-psn_0_123"]).unwrap();
        assert_eq!(options.renderer, Some(PathBuf::from("/a/b")));
        assert!(options.smoke_test);
        assert!(parse(&[]).unwrap().renderer.is_none());
        assert_eq!(parse(&["--smoke-reloads=3"]).unwrap().smoke_reloads, 3);
        assert!(parse(&["--smoke-reloads=x"]).is_err());
        assert_eq!(parse(&["--dev-server=http://localhost:9103"]).is_ok(), cfg!(feature = "dev_origin"));
    }

    #[test]
    fn navigates_only_on_the_origins_of_the_app() {
        let origins = vec![server::origin().to_string()];
        let may = |url: &str| may_navigate(&url.parse().unwrap(), &origins);
        assert!(may("about:blank"));
        assert!(may("https://127.0.0.1:43170/"));
        assert!(may("https://127.0.0.1:43170/index.html#/x"));
        assert!(!may("https://127.0.0.1:43171/"));
        assert!(!may("https://localhost:43170/"));
        assert!(!may("http://127.0.0.1:43170/"));
        assert!(!may("https://dbdc.studio/"));
        assert!(!may("about:srcdoc"));
    }
}
