use crate::models::RetentionSettings;
use std::fs;
use std::path::PathBuf;

pub fn app_config_dir() -> PathBuf {
    let base = dirs::config_dir()
        .unwrap_or_else(|| PathBuf::from("."))
        .join("com.kelylubi.kscroop");
    let _ = fs::create_dir_all(&base);
    base
}

fn settings_file_path() -> PathBuf {
    app_config_dir().join("settings.json")
}

pub fn load_settings() -> RetentionSettings {
    let path = settings_file_path();
    if let Ok(content) = fs::read_to_string(&path) {
        if let Ok(cfg) = serde_json::from_str::<RetentionSettings>(&content) {
            return cfg;
        }
    }
    let default_cfg = RetentionSettings::default();
    save_settings(&default_cfg);
    default_cfg
}

pub fn save_settings(cfg: &RetentionSettings) {
    let path = settings_file_path();
    if let Ok(json) = serde_json::to_string_pretty(cfg) {
        let _ = fs::write(path, json);
    }
}

pub fn effective_keep_count(cfg: &RetentionSettings, pkg_name: &str) -> usize {
    cfg.per_package_keep
        .get(&pkg_name.to_lowercase())
        .copied()
        .unwrap_or(cfg.default_keep_versions)
}

pub fn is_version_pinned(cfg: &RetentionSettings, pkg_name: &str, version: &str) -> bool {
    cfg.pinned_versions
        .get(&pkg_name.to_lowercase())
        .is_some_and(|list| list.iter().any(|v| v == version))
}
