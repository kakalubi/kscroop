use crate::models::{HistoryEntry, InstalledPackage};
use chrono::Local;
use std::fs;
use std::path::PathBuf;
use uuid::Uuid;

fn history_file_path() -> PathBuf {
    let base = dirs::config_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("com.kelylubi.kscroop");
    let _ = fs::create_dir_all(&base);
    base.join("history.json")
}

pub fn load_history(packages: &[InstalledPackage]) -> Vec<HistoryEntry> {
    let path = history_file_path();
    if let Ok(content) = fs::read_to_string(&path) {
        if let Ok(entries) = serde_json::from_str::<Vec<HistoryEntry>>(&content) {
            if !entries.is_empty() {
                return entries;
            }
        }
    }

    // Bootstrap initial history from local installed versions so the view has real data on day 1
    let mut seeded: Vec<HistoryEntry> = Vec::new();
    for pkg in packages {
        for v in &pkg.versions {
            if v.status == "available" {
                continue;
            }
            seeded.push(HistoryEntry {
                id: Uuid::new_v4().to_string(),
                pkg_id: pkg.id.clone(),
                name: pkg.name.clone(),
                bucket: pkg.bucket.clone(),
                version: v.version.clone(),
                action: "install".to_string(),
                time: v.date.clone(),
                duration_ms: 0,
                method: "scoop (本地记录)".to_string(),
                status: "ok".to_string(),
                message: "已安装版本".to_string(),
            });
        }
    }
    seeded.sort_by(|a, b| b.time.cmp(&a.time));
    seeded.truncate(120);
    save_history(&seeded);
    seeded
}

pub fn save_history(entries: &[HistoryEntry]) {
    let path = history_file_path();
    if let Ok(json) = serde_json::to_string_pretty(entries) {
        let _ = fs::write(path, json);
    }
}

pub fn append_history(entry: HistoryEntry) {
    let path = history_file_path();
    let mut entries: Vec<HistoryEntry> = fs::read_to_string(&path)
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok())
        .unwrap_or_default();
    entries.insert(0, entry);
    entries.truncate(300);
    save_history(&entries);
}

pub fn make_history_entry(
    pkg_id: &str,
    name: &str,
    bucket: &str,
    version: &str,
    action: &str,
    duration_ms: u64,
    method: &str,
    success: bool,
    message: &str,
) -> HistoryEntry {
    HistoryEntry {
        id: Uuid::new_v4().to_string(),
        pkg_id: pkg_id.to_string(),
        name: name.to_string(),
        bucket: bucket.to_string(),
        version: version.to_string(),
        action: action.to_string(),
        time: Local::now().format("%Y-%m-%d %H:%M").to_string(),
        duration_ms,
        method: method.to_string(),
        status: if success { "ok" } else { "fail" }.to_string(),
        message: message.to_string(),
    }
}
