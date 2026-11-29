#![cfg_attr(
    all(not(debug_assertions), target_os = "windows"),
    windows_subsystem = "windows"
)]
#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

use std::collections::HashMap;

use reqwest::{Client, Url};
use serde::Serialize;
use serde_json::Value;
use tauri::async_runtime::Mutex;

struct AppState {
    lcu_data: Mutex<Option<LcuData>>,
    client: Client,
    // Separate client with normal certificate checks for the Riot API.
    riot_client: Client,
}

#[derive(Serialize, Debug)]
struct LcuData {
    port: u16,
    password: String,
    username: String,
}

fn get_league_lcu_data() -> Result<LcuData, String> {
    #[cfg(not(target_os = "windows"))]
    let output = std::process::Command::new("sh")
        .arg("-lc")
        .arg("ps axww -o args | grep -F 'LeagueClientUx ' | grep -v grep | head -n 1")
        .output()
        .map_err(|_| "Could not run command")?;

    #[cfg(target_os = "windows")]
    let output = {
        match std::process::Command::new("powershell")
            .arg("/C")
            .arg("Get-CimInstance -Query \"SELECT * from Win32_Process WHERE name LIKE 'LeagueClientUx.exe'\" | Select-Object -ExpandProperty CommandLine")
            .creation_flags(0x08000000) // CREATE_NO_WINDOW
            .output()
        {
            Ok(output) => Ok(output),
            Err(_) => {
                std::process::Command::new("C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell")
                    .arg("/C")
                    .arg("Get-CimInstance -Query \"SELECT * from Win32_Process WHERE name LIKE 'LeagueClientUx.exe'\" | Select-Object -ExpandProperty CommandLine")
                    .creation_flags(0x08000000) // CREATE_NO_WINDOW
                    .output()
            }
        }
    }
    .map_err(|e| "Could not run command:".to_owned() + &e.to_string())?;

    let output_str = String::from_utf8_lossy(&output.stdout);

    let port_regex = "--app-port=([0-9]+)";
    let password_regex = "--remoting-auth-token=([a-zA-Z0-9_-]+)";

    let port: u16 = regex::Regex::new(port_regex)
        .expect("Could not create port regex")
        .captures(&output_str)
        .ok_or_else(|| {
            "Could not find process, powershell output: \"".to_owned() + &output_str + "\""
        })?
        .get(1)
        .ok_or_else(|| "Could not find port")?
        .as_str()
        .parse()
        .map_err(|_| "Could not parse port")?;

    let password = regex::Regex::new(password_regex)
        .expect("Could not create password regex")
        .captures(&output_str)
        .ok_or_else(|| "Could not find password")?
        .get(1)
        .ok_or_else(|| "Could not find password")?
        .as_str()
        .to_owned();

    Ok(LcuData {
        port,
        password,
        username: "riot".to_owned(),
    })
}

async fn get_lcu_response(
    state: &tauri::State<'_, AppState>,
    path: &str,
) -> Result<serde_json::Value, String> {
    send_lcu_request(state, reqwest::Method::GET, path, None, true).await
}

// `null_if_missing`: return null instead of an error when the endpoint is
// not available (404, or 403 for champ select outside champion select).
async fn send_lcu_request(
    state: &tauri::State<'_, AppState>,
    method: reqwest::Method,
    path: &str,
    body: Option<Value>,
    null_if_missing: bool,
) -> Result<serde_json::Value, String> {
    let mut lcu_data_mutex = state.lcu_data.lock().await;

    if lcu_data_mutex.is_none() {
        let new_lcu_data =
            get_league_lcu_data().map_err(|e| "Could not get lcu data: ".to_owned() + &e)?;
        *lcu_data_mutex = Some(new_lcu_data);
    }
    let lcu_data = lcu_data_mutex.as_ref().unwrap();

    let mut request = state
        .client
        .request(
            method,
            format!("https://127.0.0.1:{}/{}", lcu_data.port, path),
        )
        .basic_auth(&lcu_data.username, Some(&lcu_data.password));
    if let Some(body) = body {
        request = request.json(&body);
    }
    let res = request.send().await;

    let res = match res {
        Ok(res) => res,
        Err(e) => {
            *lcu_data_mutex = None;
            return Err("Could not get response: ".to_owned() + &e.to_string());
        }
    };

    let status = res.status();
    let body = res
        .text()
        .await
        .map_err(|e| format!("Could not read response body: {e}"))?;

    // 404: endpoint not found
    // 403: champ-select endpoints can be forbidden when not currently in champion select
    let is_champ_select_endpoint = path.starts_with("lol-champ-select/");

    if null_if_missing
        && (status == reqwest::StatusCode::NOT_FOUND
            || (is_champ_select_endpoint && status == reqwest::StatusCode::FORBIDDEN))
    {
        return Ok(serde_json::Value::Null);
    }

    if status == reqwest::StatusCode::UNAUTHORIZED {
        *lcu_data_mutex = None;
        return Err("Unauthorized".to_owned());
    }

    if !status.is_success() {
        return Err(format!("LCU returned {status}: {body}"));
    }

    // Writes often answer 204 No Content.
    if body.trim().is_empty() {
        return Ok(serde_json::Value::Null);
    }

    let json = serde_json::from_str(&body).map_err(|e| {
        format!(
            "Could not parse json: {e}; body={}",
            body.chars().take(300).collect::<String>()
        )
    })?;

    Ok(json)
}

#[tauri::command]
async fn get_champ_select_session(
    state: tauri::State<'_, AppState>,
) -> Result<serde_json::Value, String> {
    get_lcu_response(&state, "lol-champ-select/v1/session").await
}

#[tauri::command]
async fn get_current_summoner(state: tauri::State<'_, AppState>) -> Result<Value, String> {
    get_lcu_response(&state, "lol-summoner/v1/current-summoner").await
}

#[tauri::command]
async fn get_grid_champions(state: tauri::State<'_, AppState>) -> Result<Value, String> {
    get_lcu_response(&state, "lol-champ-select/v1/all-grid-champions").await
}

#[tauri::command]
async fn get_pickable_champion_ids(state: tauri::State<'_, AppState>) -> Result<Value, String> {
    get_lcu_response(&state, "lol-champ-select/v1/pickable-champion-ids").await
}

fn is_valid_riot_request(host: &str, path: &str) -> bool {
    let host_ok = host.ends_with(".api.riotgames.com")
        && host
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || c == '.' || c == '-');
    let path_ok = (path.starts_with("riot/") || path.starts_with("lol/"))
        && !path.contains("..")
        && !path.contains("://");
    host_ok && path_ok
}

// GET a Riot API endpoint. The webview cannot call the Riot API directly
// because it does not allow cross-origin requests.
// Errors: "rate_limited:<seconds>", "riot_<status>" or a network message.
#[tauri::command]
async fn riot_api_get(
    state: tauri::State<'_, AppState>,
    host: String,
    path: String,
    api_key: String,
) -> Result<Value, String> {
    if !is_valid_riot_request(&host, &path) {
        return Err("invalid_request".to_owned());
    }

    let res = state
        .riot_client
        .get(format!("https://{host}/{path}"))
        .header("X-Riot-Token", api_key)
        .send()
        .await
        .map_err(|e| format!("network: {e}"))?;

    let status = res.status();
    if status == reqwest::StatusCode::TOO_MANY_REQUESTS {
        let retry_after = res
            .headers()
            .get("Retry-After")
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.parse::<u64>().ok())
            .unwrap_or(10);
        return Err(format!("rate_limited:{retry_after}"));
    }
    if status == reqwest::StatusCode::NOT_FOUND {
        return Ok(Value::Null);
    }
    if !status.is_success() {
        // Riot explains the error in status.message, e.g. "Bad Request - ...".
        let body = res.json::<Value>().await.unwrap_or(Value::Null);
        let message = body["status"]["message"].as_str().unwrap_or("");
        return Err(format!("riot_{}: {message}", status.as_u16()));
    }

    res.json::<Value>()
        .await
        .map_err(|e| format!("Could not parse json: {e}"))
}

// The only client endpoints the app may change: rune pages, item sets and
// the summoner spells of the current champion select.
fn is_allowed_lcu_write(method: &str, path: &str) -> bool {
    let is_page_id = |p: &str| {
        p.strip_prefix("lol-perks/v1/pages/")
            .is_some_and(|id| !id.is_empty() && id.chars().all(|c| c.is_ascii_digit()))
    };
    // lol-item-sets/v1/item-sets/<summonerId>/sets
    let is_item_sets = |p: &str| {
        p.strip_prefix("lol-item-sets/v1/item-sets/")
            .and_then(|rest| rest.strip_suffix("/sets"))
            .is_some_and(|id| !id.is_empty() && id.chars().all(|c| c.is_ascii_digit()))
    };
    match method {
        "GET" => path == "lol-perks/v1/pages" || is_item_sets(path),
        "POST" => path == "lol-perks/v1/pages",
        "PUT" => is_page_id(path) || path == "lol-perks/v1/currentpage" || is_item_sets(path),
        "PATCH" => path == "lol-champ-select/v1/session/my-selection",
        _ => false,
    }
}

// Send a request that changes the League client (see is_allowed_lcu_write).
#[tauri::command]
async fn lcu_write(
    state: tauri::State<'_, AppState>,
    method: String,
    path: String,
    body: Option<Value>,
) -> Result<Value, String> {
    if !is_allowed_lcu_write(&method, &path) {
        return Err("invalid_request".to_owned());
    }
    let method =
        reqwest::Method::from_bytes(method.as_bytes()).map_err(|_| "invalid_request".to_owned())?;

    send_lcu_request(&state, method, &path, body, false).await
}

fn is_valid_lolalytics_path(path: &str) -> bool {
    path.starts_with("lol/")
        && !path.contains("..")
        && path
            .chars()
            .all(|c| c.is_ascii_lowercase() || c.is_ascii_digit() || c == '/')
}

// GET a lolalytics page (build data). The webview cannot fetch it directly
// because of CORS. Returns the HTML, or null on 404.
#[tauri::command]
async fn lolalytics_get(
    state: tauri::State<'_, AppState>,
    path: String,
    query: HashMap<String, String>,
) -> Result<Option<String>, String> {
    if !is_valid_lolalytics_path(&path) {
        return Err("invalid_request".to_owned());
    }

    let url = Url::parse_with_params(&format!("https://lolalytics.com/{path}"), &query)
        .map_err(|e| format!("invalid_request: {e}"))?;

    let res = state
        .riot_client
        .get(url)
        .send()
        .await
        .map_err(|e| format!("network: {e}"))?;

    let status = res.status();
    if status == reqwest::StatusCode::NOT_FOUND {
        return Ok(None);
    }
    if !status.is_success() {
        return Err(format!("lolalytics_{}", status.as_u16()));
    }

    res.text()
        .await
        .map(Some)
        .map_err(|e| format!("Could not read response: {e}"))
}

fn main() {
    let client = Client::builder()
        .danger_accept_invalid_certs(true)
        .build()
        .expect("Could not build client");

    let riot_client = Client::builder()
        .build()
        .expect("Could not build Riot API client");

    let state = AppState {
        lcu_data: Mutex::new(None),
        client,
        riot_client,
    };

    tauri::Builder::default()
        .plugin(tauri_plugin_window_state::Builder::new().build())
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_shell::init())
        .plugin(tauri_plugin_process::init())
        .manage(state)
        .invoke_handler(tauri::generate_handler![
            get_champ_select_session,
            get_current_summoner,
            get_grid_champions,
            get_pickable_champion_ids,
            riot_api_get,
            lolalytics_get,
            lcu_write
        ])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}

#[cfg(test)]
mod tests {
    use super::{is_allowed_lcu_write, is_valid_lolalytics_path, is_valid_riot_request};

    #[test]
    fn allows_only_rune_page_and_spell_writes() {
        assert!(is_allowed_lcu_write("GET", "lol-perks/v1/pages"));
        assert!(is_allowed_lcu_write("POST", "lol-perks/v1/pages"));
        assert!(is_allowed_lcu_write("PUT", "lol-perks/v1/pages/123"));
        assert!(is_allowed_lcu_write("PUT", "lol-perks/v1/currentpage"));
        assert!(is_allowed_lcu_write(
            "PATCH",
            "lol-champ-select/v1/session/my-selection"
        ));

        assert!(is_allowed_lcu_write(
            "GET",
            "lol-item-sets/v1/item-sets/123/sets"
        ));
        assert!(is_allowed_lcu_write(
            "PUT",
            "lol-item-sets/v1/item-sets/123/sets"
        ));
        assert!(!is_allowed_lcu_write(
            "PUT",
            "lol-item-sets/v1/item-sets/../sets"
        ));
        assert!(!is_allowed_lcu_write(
            "POST",
            "lol-item-sets/v1/item-sets/123/sets"
        ));
        assert!(!is_allowed_lcu_write("DELETE", "lol-perks/v1/pages/123"));
        assert!(!is_allowed_lcu_write("PUT", "lol-perks/v1/pages/"));
        assert!(!is_allowed_lcu_write("PUT", "lol-perks/v1/pages/1/../x"));
        assert!(!is_allowed_lcu_write("POST", "lol-login/v1/session"));
        assert!(!is_allowed_lcu_write(
            "PATCH",
            "lol-champ-select/v1/session/actions/1"
        ));
    }

    #[test]
    fn validates_lolalytics_paths() {
        assert!(is_valid_lolalytics_path("lol/katarina/build/"));
        assert!(is_valid_lolalytics_path("lol/katarina/vs/lux/build/"));
        assert!(!is_valid_lolalytics_path("api/x"));
        assert!(!is_valid_lolalytics_path("lol/../x"));
        assert!(!is_valid_lolalytics_path("lol/x?a=b"));
        assert!(!is_valid_lolalytics_path("lol/@evil.com/x"));
    }

    #[test]
    fn accepts_riot_endpoints() {
        assert!(is_valid_riot_request(
            "europe.api.riotgames.com",
            "lol/match/v5/matches/EUW1_1"
        ));
        assert!(is_valid_riot_request(
            "euw1.api.riotgames.com",
            "riot/account/v1/accounts/by-riot-id/a/b"
        ));
    }

    #[test]
    fn rejects_other_hosts_and_paths() {
        assert!(!is_valid_riot_request("evil.com", "lol/x"));
        assert!(!is_valid_riot_request(
            "evil.com/.api.riotgames.com",
            "lol/x"
        ));
        assert!(!is_valid_riot_request("euw1.api.riotgames.com", "admin/x"));
        assert!(!is_valid_riot_request("euw1.api.riotgames.com", "lol/../x"));
    }
}
