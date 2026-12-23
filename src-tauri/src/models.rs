use serde::{Deserialize, Serialize};
use std::collections::HashMap;

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct RetentionSettings {
    /// Global default number of old versions to keep (excluding `current`)
    pub default_keep_versions: usize,
    /// Per-package override: lowercase pkg name -> keep N old versions
    pub per_package_keep: HashMap<String, usize>,
    /// Per-package pinned versions that will NEVER be auto-cleaned
    pub pinned_versions: HashMap<String, Vec<String>>,
    /// Automatically prune excess unpinned old versions after package updates
    pub auto_cleanup_after_update: bool,
}

impl Default for RetentionSettings {
    fn default() -> Self {
        Self {
            default_keep_versions: 2,
            per_package_keep: HashMap::new(),
            pinned_versions: HashMap::new(),
            auto_cleanup_after_update: false,
        }
    }
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScoopConfigData {
    pub installed: bool,
    pub scoop_root: String,
    pub proxy: String,
    pub aria2_enabled: bool,
    pub aria2_warning_enabled: bool,
    pub scoop_repo: String,
    pub scoop_branch: String,
    pub no_junction: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ScoopInitOptions {
    pub scoop_dir: String,
    pub scoop_global_dir: String,
    pub scoop_cache_dir: String,
    pub installer_url: String,
    pub proxy: String,
    pub run_as_admin: bool,
    pub enable_aria2: bool,
    pub install_essentials: Vec<String>,
    pub add_buckets: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ProxyStatus {
    pub configured: Option<String>,
    pub reachable: bool,
    pub latency_ms: Option<u64>,
    pub aria2_enabled: bool,
    pub scoop_root: String,
    pub last_update: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct BucketInfo {
    pub id: String,
    pub name: String,
    pub remote_url: String,
    pub branch: String,
    pub last_commit_time: String,
    pub manifest_count: usize,
    pub installed_count: usize,
    pub update_count: usize,
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PackageVersion {
    pub version: String,
    /// "available" | "current" | "installed"
    pub status: String,
    pub date: String,
    pub size_bytes: u64,
    pub source: String,
    pub note: String,
    pub pinned: bool,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct AlternateBucket {
    pub bucket: String,
    pub version: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct InstalledPackage {
    pub id: String,
    pub provider: String,
    pub bucket: String,
    pub name: String,
    pub current: String,
    pub latest: String,
    pub has_update: bool,
    pub held: bool,
    pub size_bytes: u64,
    pub description: String,
    pub homepage: String,
    pub license: String,
    pub install_path: String,
    pub notes: String,
    pub depends: Vec<String>,
    pub versions: Vec<PackageVersion>,
    pub available_buckets: Vec<AlternateBucket>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CatalogPackage {
    pub id: String,
    pub bucket: String,
    pub name: String,
    pub version: String,
    pub description: String,
    pub homepage: String,
    pub license: String,
    pub installed: bool,
    pub current_version: Option<String>,
    pub has_update: bool,
    pub held: bool,
    pub tags: Vec<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct HistoryEntry {
    pub id: String,
    pub pkg_id: String,
    pub name: String,
    pub bucket: String,
    pub version: String,
    pub action: String,
    pub time: String,
    pub duration_ms: u64,
    pub method: String,
    pub status: String, // "ok" | "fail"
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CleanupItem {
    pub id: String,
    pub kind: String, // "old_version" | "cache"
    pub label: String,
    pub pkg_name: Option<String>,
    pub size_bytes: u64,
    pub path: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceSnapshot {
    pub proxy: ProxyStatus,
    pub scoop_config: ScoopConfigData,
    pub retention: RetentionSettings,
    pub buckets: Vec<BucketInfo>,
    pub packages: Vec<InstalledPackage>,
    pub history: Vec<HistoryEntry>,
    pub cleanup_items: Vec<CleanupItem>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct LogEvent {
    pub time: String,
    pub level: String, // "info" | "ok" | "warn" | "err"
    pub message: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DownloadProgressEvent {
    pub active: bool,
    pub percent: Option<u8>,
    pub downloaded: String,
    pub total: String,
    pub speed: String,
    pub eta: String,
    pub raw: String,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CustomLocalePack {
    pub code: String,
    pub name: String,
    pub path: String,
    pub messages: HashMap<String, String>,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct OperationResult {
    pub success: bool,
    pub message: String,
    pub duration_ms: u64,
}
