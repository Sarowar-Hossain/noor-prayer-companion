//! Signed-in account on this PC, and the loopback half of the desktop Google sign-in.
//!
//! The account record (server URL, user, refresh token, device id) is a small JSON
//! document encrypted with Windows DPAPI for the current Windows user, so another
//! account on the PC (or a copied file) cannot read the refresh token. The webview
//! holds only the short-lived access token in memory.
//!
//! Google sign-in (see server/src/routes/google-flow.ts): the app listens on
//! 127.0.0.1:<random port>, opens the server's start URL in the browser, and waits
//! for one GET /callback?code=..&state=.. from the browser.

use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::io::{Read, Write};
use std::net::TcpListener;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::{Duration, Instant};

const FILE_NAME: &str = "account-v1.bin";
const ENTROPY: &[u8] = b"noor-account-v1";

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
#[serde(rename_all = "camelCase")]
pub struct StoredAccount {
    pub server_url: String,
    pub refresh_token: String,
    pub device_id: Option<String>,
    /// The last known profile, shown while offline.
    pub user: serde_json::Value,
}

pub fn account_path(dir: &Path) -> PathBuf { dir.join(FILE_NAME) }

pub fn load(dir: &Path) -> Result<Option<StoredAccount>, String> {
    let path = account_path(dir);
    let Ok(sealed) = std::fs::read(&path) else { return Ok(None) };
    let plain = unprotect(&sealed)?;
    // A record that does not parse is treated as signed out rather than an error.
    Ok(serde_json::from_slice(&plain).ok())
}

pub fn save(dir: &Path, account: &StoredAccount) -> Result<(), String> {
    if account.refresh_token.len() > 400 || account.server_url.len() > 300 { return Err("Account record is too large".into()) }
    let plain = serde_json::to_vec(account).map_err(|e| e.to_string())?;
    let sealed = protect(&plain)?;
    std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
    let path = account_path(dir);
    let temp = path.with_extension("tmp");
    std::fs::write(&temp, sealed).map_err(|e| e.to_string())?;
    std::fs::rename(&temp, &path).map_err(|e| e.to_string())
}

pub fn clear(dir: &Path) -> Result<(), String> {
    match std::fs::remove_file(account_path(dir)) {
        Ok(()) => Ok(()),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(()),
        Err(error) => Err(error.to_string()),
    }
}

#[cfg(windows)]
fn protect(plain: &[u8]) -> Result<Vec<u8>, String> {
    use windows::Win32::Security::Cryptography::{CryptProtectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB};
    let input = CRYPT_INTEGER_BLOB { cbData: plain.len() as u32, pbData: plain.as_ptr() as *mut u8 };
    let entropy = CRYPT_INTEGER_BLOB { cbData: ENTROPY.len() as u32, pbData: ENTROPY.as_ptr() as *mut u8 };
    let mut output = CRYPT_INTEGER_BLOB::default();
    unsafe {
        CryptProtectData(&input, windows::core::w!("Noor account"), Some(&entropy), None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut output).map_err(|e| e.to_string())?;
        Ok(take_blob(output))
    }
}

#[cfg(windows)]
fn unprotect(sealed: &[u8]) -> Result<Vec<u8>, String> {
    use windows::Win32::Security::Cryptography::{CryptUnprotectData, CRYPTPROTECT_UI_FORBIDDEN, CRYPT_INTEGER_BLOB};
    let input = CRYPT_INTEGER_BLOB { cbData: sealed.len() as u32, pbData: sealed.as_ptr() as *mut u8 };
    let entropy = CRYPT_INTEGER_BLOB { cbData: ENTROPY.len() as u32, pbData: ENTROPY.as_ptr() as *mut u8 };
    let mut output = CRYPT_INTEGER_BLOB::default();
    unsafe {
        CryptUnprotectData(&input, None, Some(&entropy), None, None, CRYPTPROTECT_UI_FORBIDDEN, &mut output).map_err(|_| "The saved sign-in could not be read; please sign in again".to_string())?;
        Ok(take_blob(output))
    }
}

#[cfg(windows)]
unsafe fn take_blob(blob: windows::Win32::Security::Cryptography::CRYPT_INTEGER_BLOB) -> Vec<u8> {
    use windows::Win32::Foundation::{LocalFree, HLOCAL};
    let bytes = std::slice::from_raw_parts(blob.pbData, blob.cbData as usize).to_vec();
    let _ = LocalFree(Some(HLOCAL(blob.pbData as *mut _)));
    bytes
}

#[cfg(not(windows))]
fn protect(_plain: &[u8]) -> Result<Vec<u8>, String> { Err("Saving the sign-in needs Windows".into()) }
#[cfg(not(windows))]
fn unprotect(_sealed: &[u8]) -> Result<Vec<u8>, String> { Err("Reading the sign-in needs Windows".into()) }

// ---------------------------------------------------------------- loopback

#[derive(Debug, Clone, Serialize, PartialEq, Eq, Default)]
#[serde(rename_all = "camelCase")]
pub struct LoopbackResult {
    pub code: Option<String>,
    pub state: Option<String>,
    pub error: Option<String>,
}

/// Listeners waiting for the browser, by port.
#[derive(Default)]
pub struct Loopbacks(pub Mutex<HashMap<u16, TcpListener>>);

pub fn loopback_start(loopbacks: &Loopbacks) -> Result<u16, String> {
    let listener = TcpListener::bind(("127.0.0.1", 0)).map_err(|e| e.to_string())?;
    listener.set_nonblocking(true).map_err(|e| e.to_string())?;
    let port = listener.local_addr().map_err(|e| e.to_string())?.port();
    loopbacks.0.lock().map_err(|_| "busy")?.insert(port, listener);
    Ok(port)
}

pub fn loopback_cancel(loopbacks: &Loopbacks, port: u16) {
    if let Ok(mut map) = loopbacks.0.lock() { map.remove(&port); }
}

/// Waits (up to `timeout`) for the browser's GET /callback and answers it with a short page.
pub fn loopback_wait(loopbacks: &Loopbacks, port: u16, timeout: Duration, page: &str) -> Result<LoopbackResult, String> {
    let deadline = Instant::now() + timeout;
    loop {
        let accepted = {
            let map = loopbacks.0.lock().map_err(|_| "busy")?;
            let Some(listener) = map.get(&port) else { return Err("Sign-in was cancelled".into()) };
            listener.accept()
        };
        match accepted {
            Ok((mut stream, _)) => {
                let _ = stream.set_nonblocking(false);
                let _ = stream.set_read_timeout(Some(Duration::from_secs(5)));
                let mut buffer = [0u8; 4096];
                let read = stream.read(&mut buffer).unwrap_or(0);
                let request = String::from_utf8_lossy(&buffer[..read]);
                let Some(result) = parse_callback(&request) else {
                    // Favicon or anything else: answer and keep waiting.
                    let _ = stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n");
                    continue;
                };
                let body = page.as_bytes();
                let header = format!("HTTP/1.1 200 OK\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nCache-Control: no-store\r\nConnection: close\r\n\r\n", body.len());
                let _ = stream.write_all(header.as_bytes());
                let _ = stream.write_all(body);
                loopback_cancel(loopbacks, port);
                return Ok(result);
            }
            Err(error) if error.kind() == std::io::ErrorKind::WouldBlock => {
                if Instant::now() >= deadline {
                    loopback_cancel(loopbacks, port);
                    return Err("Sign-in timed out".into());
                }
                std::thread::sleep(Duration::from_millis(100));
            }
            Err(error) => { loopback_cancel(loopbacks, port); return Err(error.to_string()) }
        }
    }
}

/// `GET /callback?code=..&state=.. HTTP/1.1` -> its parameters.
pub fn parse_callback(request: &str) -> Option<LoopbackResult> {
    let line = request.lines().next()?;
    let mut parts = line.split(' ');
    if parts.next()? != "GET" { return None }
    let target = parts.next()?;
    let query = target.strip_prefix("/callback?")?;
    let mut result = LoopbackResult::default();
    for pair in query.split('&') {
        let (key, value) = pair.split_once('=').unwrap_or((pair, ""));
        let value = percent_decode(value);
        if value.len() > 512 { continue }
        match key {
            "code" => result.code = Some(value),
            "state" => result.state = Some(value),
            "error" => result.error = Some(value),
            _ => {}
        }
    }
    Some(result)
}

fn percent_decode(value: &str) -> String {
    let bytes = value.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        let hex = if bytes[i] == b'%' && i + 3 <= bytes.len() {
            std::str::from_utf8(&bytes[i + 1..i + 3]).ok().and_then(|h| u8::from_str_radix(h, 16).ok())
        } else { None };
        match (bytes[i], hex) {
            (b'%', Some(b)) => { out.push(b); i += 3; }
            (b'+', _) => { out.push(b' '); i += 1; }
            (b, _) => { out.push(b); i += 1; }
        }
    }
    String::from_utf8_lossy(&out).into_owned()
}

/// Only the server's own Google start page may be opened by the sign-in flow.
pub fn allowed_sign_in_url(url: &str) -> bool {
    let Some(rest) = url.strip_prefix("https://").or_else(|| url.strip_prefix("http://127.0.0.1:")).or_else(|| url.strip_prefix("http://localhost:")) else { return false };
    let Some(slash) = rest.find('/') else { return false };
    let (host, path) = rest.split_at(slash);
    !host.is_empty() && !host.contains('@') && path.starts_with("/v1/auth/google/start?") && !url.chars().any(char::is_whitespace)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parses_the_callback_request() {
        let r = parse_callback("GET /callback?code=abc_D-1&state=s%2B1&x=y HTTP/1.1\r\nHost: 127.0.0.1\r\n\r\n").unwrap();
        assert_eq!(r, LoopbackResult { code: Some("abc_D-1".into()), state: Some("s+1".into()), error: None });
        assert_eq!(parse_callback("GET /callback?error=access_denied&state=q HTTP/1.1").unwrap().error.as_deref(), Some("access_denied"));
        assert!(parse_callback("GET /favicon.ico HTTP/1.1").is_none());
        assert!(parse_callback("POST /callback?code=1 HTTP/1.1").is_none());
        assert_eq!(percent_decode("a%2"), "a%2");
        assert_eq!(percent_decode("%E0%A6%A8"), "ন");
    }

    #[test]
    fn opens_only_the_servers_google_start_page() {
        assert!(allowed_sign_in_url("https://api.example.com/v1/auth/google/start?port=1&state=a&challenge=b"));
        assert!(allowed_sign_in_url("http://127.0.0.1:8787/v1/auth/google/start?port=1"));
        assert!(!allowed_sign_in_url("http://evil.example/v1/auth/google/start?x"));
        assert!(!allowed_sign_in_url("https://api.example.com/admin"));
        assert!(!allowed_sign_in_url("https://user@evil.example/v1/auth/google/start?x"));
        assert!(!allowed_sign_in_url("file:///C:/x"));
    }

    #[test]
    fn loopback_receives_one_callback() {
        let loopbacks = Loopbacks::default();
        let port = loopback_start(&loopbacks).unwrap();
        let client = std::thread::spawn(move || {
            std::thread::sleep(Duration::from_millis(150));
            let mut stream = std::net::TcpStream::connect(("127.0.0.1", port)).unwrap();
            stream.write_all(b"GET /callback?code=c0de&state=st HTTP/1.1\r\nHost: x\r\n\r\n").unwrap();
            let mut answer = String::new();
            stream.read_to_string(&mut answer).unwrap();
            answer
        });
        let result = loopback_wait(&loopbacks, port, Duration::from_secs(5), "<p>done</p>").unwrap();
        assert_eq!(result.code.as_deref(), Some("c0de"));
        assert!(client.join().unwrap().contains("<p>done</p>"));
        assert!(loopbacks.0.lock().unwrap().is_empty(), "listener closed after use");
    }

    #[test]
    fn loopback_times_out_and_can_be_cancelled() {
        let loopbacks = Loopbacks::default();
        let port = loopback_start(&loopbacks).unwrap();
        assert_eq!(loopback_wait(&loopbacks, port, Duration::from_millis(200), "").unwrap_err(), "Sign-in timed out");
        let port = loopback_start(&loopbacks).unwrap();
        loopback_cancel(&loopbacks, port);
        assert_eq!(loopback_wait(&loopbacks, port, Duration::from_secs(1), "").unwrap_err(), "Sign-in was cancelled");
    }

    #[cfg(windows)]
    #[test]
    fn account_round_trips_encrypted() {
        let dir = std::env::temp_dir().join(format!("noor-account-test-{}", std::process::id()));
        let account = StoredAccount { server_url: "http://127.0.0.1:8787".into(), refresh_token: "secret-refresh-token".into(), device_id: Some("d".into()), user: serde_json::json!({"email": "a@b.c"}) };
        save(&dir, &account).unwrap();
        let raw = std::fs::read(account_path(&dir)).unwrap();
        assert!(!String::from_utf8_lossy(&raw).contains("secret-refresh-token"), "stored encrypted");
        assert_eq!(load(&dir).unwrap(), Some(account));
        std::fs::write(account_path(&dir), b"garbage").unwrap();
        assert!(load(&dir).is_err());
        clear(&dir).unwrap();
        assert_eq!(load(&dir).unwrap(), None);
        clear(&dir).unwrap();
        let _ = std::fs::remove_dir_all(&dir);
    }
}
