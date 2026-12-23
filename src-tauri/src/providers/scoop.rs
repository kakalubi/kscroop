use crate::models::{
    AlternateBucket, BucketInfo, CatalogPackage, CleanupItem, DownloadProgressEvent,
    InstalledPackage, LogEvent, OperationResult, PackageVersion, ProxyStatus, RetentionSettings,
    ScoopConfigData, ScoopInitOptions,
};
use crate::providers::PackageProvider;
use crate::settings;
use chrono::{DateTime, Local};
use rayon::prelude::*;
use serde_json::Value;
use std::collections::HashMap;
use std::fs;
use std::io::Read;
use std::net::{SocketAddr, TcpStream};
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Emitter};

#[cfg(windows)]
use std::os::windows::process::CommandExt;

#[cfg(windows)]
const CREATE_NO_WINDOW: u32 = 0x08000000;

pub struct ScoopProvider {
    root: PathBuf,
}

impl ScoopProvider {
    pub fn new() -> Self {
        let root = std::env::var("SCOOP")
            .ok()
            .filter(|s| !s.trim().is_empty())
            .map(PathBuf::from)
            .unwrap_or_else(|| {
                dirs::home_dir()
                    .unwrap_or_else(|| PathBuf::from("."))
                    .join("scoop")
            });
        Self { root }
    }

    #[allow(dead_code)]
    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn buckets_dir(&self) -> PathBuf {
        self.root.join("buckets")
    }

    pub fn apps_dir(&self) -> PathBuf {
        self.root.join("apps")
    }

    pub fn cache_dir(&self) -> PathBuf {
        self.root.join("cache")
    }

    fn scoop_config_path() -> PathBuf {
        dirs::home_dir()
            .unwrap_or_else(|| PathBuf::from("."))
            .join(".config")
            .join("scoop")
            .join("config.json")
    }

    fn read_scoop_config(&self) -> Value {
        let cfg_path = Self::scoop_config_path();
        fs::read_to_string(cfg_path)
            .ok()
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or(Value::Null)
    }

    pub fn get_scoop_config_data(&self) -> ScoopConfigData {
        let cfg = self.read_scoop_config();
        let installed = self.root.join("shims").join("scoop.ps1").is_file()
            || self.root.join("apps").join("scoop").is_dir();
        ScoopConfigData {
            installed,
            scoop_root: self.root.to_string_lossy().to_string(),
            proxy: cfg
                .get("proxy")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_string(),
            aria2_enabled: cfg
                .get("aria2-enabled")
                .and_then(|v| v.as_bool())
                .unwrap_or(true),
            aria2_warning_enabled: cfg
                .get("aria2-warning-enabled")
                .and_then(|v| v.as_bool())
                .unwrap_or(false),
            scoop_repo: cfg
                .get("scoop_repo")
                .and_then(|v| v.as_str())
                .unwrap_or("https://github.com/ScoopInstaller/Scoop")
                .to_string(),
            scoop_branch: cfg
                .get("scoop_branch")
                .and_then(|v| v.as_str())
                .unwrap_or("master")
                .to_string(),
            no_junction: cfg
                .get("no_junction")
                .and_then(|v| v.as_bool())
                .unwrap_or(false),
        }
    }

    pub fn save_scoop_config_data(&self, data: &ScoopConfigData) -> Result<(), String> {
        let path = Self::scoop_config_path();
        if let Some(parent) = path.parent() {
            fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let mut val = self.read_scoop_config();
        if !val.is_object() {
            val = serde_json::json!({});
        }
        let obj = val.as_object_mut().ok_or("config.json 格式异常")?;
        let p = data.proxy.trim();
        if p.is_empty() {
            obj.remove("proxy");
        } else {
            obj.insert("proxy".into(), Value::String(p.to_string()));
        }
        obj.insert("aria2-enabled".into(), Value::Bool(data.aria2_enabled));
        obj.insert(
            "aria2-warning-enabled".into(),
            Value::Bool(data.aria2_warning_enabled),
        );
        if !data.scoop_repo.trim().is_empty() {
            obj.insert(
                "scoop_repo".into(),
                Value::String(data.scoop_repo.trim().to_string()),
            );
        }
        if !data.scoop_branch.trim().is_empty() {
            obj.insert(
                "scoop_branch".into(),
                Value::String(data.scoop_branch.trim().to_string()),
            );
        }
        obj.insert("no_junction".into(), Value::Bool(data.no_junction));

        let serialized = serde_json::to_string_pretty(&val).map_err(|e| e.to_string())?;
        fs::write(&path, serialized).map_err(|e| format!("保存 config.json 失败: {}", e))
    }

    pub fn configured_proxy(&self) -> Option<String> {
        let cfg = self.read_scoop_config();
        cfg.get("proxy")
            .and_then(|v| v.as_str())
            .map(|s| s.trim().to_string())
            .filter(|s| !s.is_empty() && s != "none" && s != "currentuser")
    }

    fn format_git_proxy(proxy: &str) -> String {
        if proxy.starts_with("http://")
            || proxy.starts_with("https://")
            || proxy.starts_with("socks")
        {
            proxy.to_string()
        } else {
            format!("http://{}", proxy)
        }
    }

    fn manifest_dir(bucket_path: &Path) -> PathBuf {
        let sub = bucket_path.join("bucket");
        if sub.is_dir() {
            sub
        } else {
            bucket_path.to_path_buf()
        }
    }

    fn load_bucket_manifest_json(&self, bucket: &str, app_name: &str) -> Option<Value> {
        let bdir = Self::manifest_dir(&self.buckets_dir().join(bucket));
        let path = bdir.join(format!("{}.json", app_name));
        let content = fs::read_to_string(path).ok()?;
        serde_json::from_str(&content).ok()
    }
}

impl PackageProvider for ScoopProvider {
    fn id(&self) -> &'static str {
        "scoop"
    }

    fn probe_proxy(&self) -> ProxyStatus {
        let cfg = self.read_scoop_config();
        let proxy = self.configured_proxy();
        let aria2_enabled = cfg
            .get("aria2-enabled")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        let last_update = cfg
            .get("last_update")
            .and_then(|v| v.as_str())
            .map(|s| s.to_string());

        let (reachable, latency_ms) = if let Some(ref p) = proxy {
            let clean = p
                .trim_start_matches("http://")
                .trim_start_matches("https://")
                .trim_start_matches("socks5://")
                .split('@')
                .last()
                .unwrap_or(p);
            if let Ok(addr) = clean.parse::<SocketAddr>() {
                let start = Instant::now();
                match TcpStream::connect_timeout(&addr, Duration::from_millis(800)) {
                    Ok(_) => (true, Some(start.elapsed().as_millis() as u64)),
                    Err(_) => (false, None),
                }
            } else {
                (false, None)
            }
        } else {
            (false, None)
        };

        ProxyStatus {
            configured: proxy,
            reachable,
            latency_ms,
            aria2_enabled,
            scoop_root: self.root.to_string_lossy().to_string(),
            last_update,
        }
    }

    fn list_buckets(&self) -> Vec<BucketInfo> {
        let dir = self.buckets_dir();
        let Ok(entries) = fs::read_dir(&dir) else {
            return vec![];
        };

        let dirs: Vec<PathBuf> = entries
            .flatten()
            .map(|e| e.path())
            .filter(|p| p.is_dir())
            .collect();

        let mut buckets: Vec<BucketInfo> = dirs
            .into_par_iter()
            .filter_map(|path| {
                let name = path.file_name()?.to_string_lossy().to_string();
                let mdir = Self::manifest_dir(&path);
                let manifest_count = fs::read_dir(&mdir)
                    .map(|rd| {
                        rd.flatten()
                            .filter(|e| {
                                e.path()
                                    .extension()
                                    .and_then(|x| x.to_str())
                                    .is_some_and(|ext| ext.eq_ignore_ascii_case("json"))
                            })
                            .count()
                    })
                    .unwrap_or(0);

                let remote_url = run_git_capture(&path, &["remote", "get-url", "origin"])
                    .unwrap_or_else(|| "local".to_string());
                let branch = run_git_capture(&path, &["rev-parse", "--abbrev-ref", "HEAD"])
                    .unwrap_or_else(|| "master".to_string());
                let last_commit_time = run_git_capture(&path, &["log", "-1", "--format=%ci"])
                    .map(|s| s.chars().take(16).collect())
                    .unwrap_or_else(|| "—".to_string());

                Some(BucketInfo {
                    id: name.clone(),
                    name,
                    remote_url,
                    branch,
                    last_commit_time,
                    manifest_count,
                    installed_count: 0,
                    update_count: 0,
                    path: path.to_string_lossy().to_string(),
                })
            })
            .collect();

        buckets.sort_by(|a, b| a.name.to_lowercase().cmp(&b.name.to_lowercase()));
        buckets
    }

    fn list_installed(&self) -> Vec<InstalledPackage> {
        let dir = self.apps_dir();
        let Ok(entries) = fs::read_dir(&dir) else {
            return vec![];
        };

        let app_dirs: Vec<PathBuf> = entries
            .flatten()
            .map(|e| e.path())
            .filter(|p| p.is_dir())
            .collect();

        // Collect all bucket names once to check multi-bucket availability for each installed app
        let all_bucket_names: Vec<String> = fs::read_dir(self.buckets_dir())
            .map(|rd| {
                rd.flatten()
                    .filter(|e| e.path().is_dir())
                    .map(|e| e.file_name().to_string_lossy().to_string())
                    .collect()
            })
            .unwrap_or_default();

        let retention = settings::load_settings();

        let mut packages: Vec<InstalledPackage> = app_dirs
            .into_par_iter()
            .filter_map(|app_path| {
                let name = app_path.file_name()?.to_string_lossy().to_string();
                if name.eq_ignore_ascii_case("scoop") {
                    return None;
                }

                let current_dir = app_path.join("current");
                if !current_dir.exists() {
                    return None;
                }

                let install_json: Value = read_first_json(&current_dir, &["scoop-install.json", "install.json"]);

                let manifest_json: Value = read_first_json(&current_dir, &["scoop-manifest.json", "manifest.json"]);

                let bucket = install_json
                    .get("bucket")
                    .and_then(|v| v.as_str())
                    .unwrap_or("main")
                    .to_string();

                let held = install_json
                    .get("hold")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false);

                let current_version = manifest_json
                    .get("version")
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string())
                    .or_else(|| {
                        fs::read_link(&current_dir)
                            .ok()
                            .and_then(|p| p.file_name().map(|f| f.to_string_lossy().to_string()))
                    })
                    .unwrap_or_else(|| "unknown".to_string());

                let latest_manifest = self.load_bucket_manifest_json(&bucket, &name);
                let latest_version = latest_manifest
                    .as_ref()
                    .and_then(|m| m.get("version"))
                    .and_then(|v| v.as_str())
                    .map(|s| s.to_string())
                    .unwrap_or_else(|| current_version.clone());

                let has_update = latest_version != current_version && latest_version != "unknown";

                let description = manifest_json
                    .get("description")
                    .and_then(|v| v.as_str())
                    .or_else(|| {
                        latest_manifest
                            .as_ref()
                            .and_then(|m| m.get("description"))
                            .and_then(|v| v.as_str())
                    })
                    .unwrap_or("暂无描述")
                    .to_string();

                let homepage = manifest_json
                    .get("homepage")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();

                let license = extract_license(&manifest_json);
                let notes = extract_notes(&manifest_json);
                let depends = extract_depends(&manifest_json);

                // Enumerate installed version folders
                let mut versions: Vec<PackageVersion> = Vec::new();
                if has_update {
                    versions.push(PackageVersion {
                        version: latest_version.clone(),
                        status: "available".to_string(),
                        date: "远端最新".to_string(),
                        size_bytes: 0,
                        source: format!("{}/{}.json", bucket, name),
                        note: "Bucket 上游可用新版本".to_string(),
                        pinned: false,
                    });
                }

                let mut local_versions: Vec<PackageVersion> = Vec::new();
                let mut current_size = 0u64;
                if let Ok(sub_entries) = fs::read_dir(&app_path) {
                    for sub in sub_entries.flatten() {
                        let p = sub.path();
                        if !p.is_dir() {
                            continue;
                        }
                        let vname = sub.file_name().to_string_lossy().to_string();
                        if vname == "current" {
                            continue;
                        }
                        let is_current = vname == current_version;
                        let sz = quick_dir_size(&p, 2);
                        if is_current {
                            current_size = sz;
                        }
                        let date = p
                            .metadata()
                            .ok()
                            .and_then(|m| m.modified().ok())
                            .map(|t| {
                                let dt: DateTime<Local> = t.into();
                                dt.format("%Y-%m-%d %H:%M").to_string()
                            })
                            .unwrap_or_else(|| "—".to_string());

                        let pinned = !is_current
                            && settings::is_version_pinned(&retention, &name, &vname);

                        local_versions.push(PackageVersion {
                            version: vname,
                            status: if is_current { "current" } else { "installed" }.to_string(),
                            date,
                            size_bytes: sz,
                            source: "本地保留".to_string(),
                            note: if is_current {
                                if held {
                                    "当前激活版本（已 Hold 锁定）".to_string()
                                } else {
                                    "当前激活版本（shim 已链接）".to_string()
                                }
                            } else if pinned {
                                "已固定保留（按策略自动清理时会跳过此版本）".to_string()
                            } else {
                                "本地历史版本，可一键切换回滚".to_string()
                            },
                            pinned,
                        });
                    }
                }
                local_versions.sort_by(|a, b| b.date.cmp(&a.date));
                versions.extend(local_versions);

                let mut available_buckets: Vec<AlternateBucket> = all_bucket_names
                    .iter()
                    .filter_map(|bname| {
                        let m = self.load_bucket_manifest_json(bname, &name)?;
                        let ver = m
                            .get("version")
                            .and_then(|v| v.as_str())
                            .unwrap_or("—")
                            .to_string();
                        Some(AlternateBucket {
                            bucket: bname.clone(),
                            version: ver,
                        })
                    })
                    .collect();
                available_buckets.sort_by(|a, b| a.bucket.to_lowercase().cmp(&b.bucket.to_lowercase()));

                let id = format!("{}/{}", bucket, name);
                Some(InstalledPackage {
                    id,
                    provider: "scoop".to_string(),
                    bucket,
                    name,
                    current: current_version,
                    latest: latest_version,
                    has_update,
                    held,
                    size_bytes: current_size,
                    description,
                    homepage,
                    license,
                    install_path: current_dir.to_string_lossy().to_string(),
                    notes,
                    depends,
                    versions,
                    available_buckets,
                })
            })
            .collect();

        packages.sort_by(|a, b| {
            b.has_update
                .cmp(&a.has_update)
                .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
        });
        packages
    }

    fn browse_bucket(&self, bucket_name: &str) -> Result<Vec<CatalogPackage>, String> {
        let bucket_path = self.buckets_dir().join(bucket_name);
        if !bucket_path.is_dir() {
            return Err(format!("Bucket '{}' 不存在", bucket_name));
        }

        let installed_map: HashMap<String, InstalledPackage> = self
            .list_installed()
            .into_iter()
            .map(|p| (p.name.to_lowercase(), p))
            .collect();

        let mdir = Self::manifest_dir(&bucket_path);
        let Ok(entries) = fs::read_dir(&mdir) else {
            return Ok(vec![]);
        };

        let files: Vec<PathBuf> = entries
            .flatten()
            .map(|e| e.path())
            .filter(|p| {
                p.is_file()
                    && p.extension()
                        .and_then(|x| x.to_str())
                        .is_some_and(|ext| ext.eq_ignore_ascii_case("json"))
            })
            .collect();

        let mut items: Vec<CatalogPackage> = files
            .into_par_iter()
            .filter_map(|file| {
                let name = file.file_stem()?.to_string_lossy().to_string();
                let content = fs::read_to_string(&file).ok()?;
                let json: Value = serde_json::from_str(&content).ok()?;
                let version = json
                    .get("version")
                    .and_then(|v| v.as_str())
                    .unwrap_or("—")
                    .to_string();
                let description = json
                    .get("description")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                let homepage = json
                    .get("homepage")
                    .and_then(|v| v.as_str())
                    .unwrap_or("")
                    .to_string();
                let license = extract_license(&json);
                let tags = infer_tags(&name, &description);

                let inst = installed_map.get(&name.to_lowercase());
                let installed = inst.is_some();
                let current_version = inst.map(|p| p.current.clone());
                let has_update = inst.is_some_and(|p| p.current != version && version != "—");
                let held = inst.is_some_and(|p| p.held);

                Some(CatalogPackage {
                    id: format!("{}/{}", bucket_name, name),
                    bucket: bucket_name.to_string(),
                    name,
                    version,
                    description,
                    homepage,
                    license,
                    installed,
                    current_version,
                    has_update,
                    held,
                    tags,
                })
            })
            .collect();

        items.sort_by(|a, b| {
            b.installed
                .cmp(&a.installed)
                .then_with(|| a.name.to_lowercase().cmp(&b.name.to_lowercase()))
        });
        Ok(items)
    }

    fn scan_cleanup(&self) -> Vec<CleanupItem> {
        let mut items = Vec::new();

        // 1. Old versions inside apps/*
        for pkg in self.list_installed() {
            let old_vers: Vec<&PackageVersion> = pkg
                .versions
                .iter()
                .filter(|v| v.status == "installed")
                .collect();
            if !old_vers.is_empty() {
                let total_sz: u64 = old_vers.iter().map(|v| v.size_bytes).sum();
                let ver_list = old_vers
                    .iter()
                    .map(|v| v.version.as_str())
                    .collect::<Vec<_>>()
                    .join(", ");
                items.push(CleanupItem {
                    id: format!("old:{}", pkg.name),
                    kind: "old_version".to_string(),
                    label: format!("{}/{} ({})", pkg.bucket, pkg.name, ver_list),
                    pkg_name: Some(pkg.name.clone()),
                    size_bytes: total_sz,
                    path: self.apps_dir().join(&pkg.name).to_string_lossy().to_string(),
                });
            }
        }

        // 2. Download cache inside scoop/cache
        let cache = self.cache_dir();
        if cache.is_dir() {
            let mut cache_bytes = 0u64;
            let mut file_count = 0usize;
            if let Ok(rd) = fs::read_dir(&cache) {
                for entry in rd.flatten() {
                    if let Ok(meta) = entry.metadata() {
                        if meta.is_file() {
                            cache_bytes += meta.len();
                            file_count += 1;
                        }
                    }
                }
            }
            if file_count > 0 {
                items.push(CleanupItem {
                    id: "cache:all".to_string(),
                    kind: "cache".to_string(),
                    label: format!("Scoop 下载缓存（{} 个归档文件）", file_count),
                    pkg_name: None,
                    size_bytes: cache_bytes,
                    path: cache.to_string_lossy().to_string(),
                });
            }
        }

        items.sort_by(|a, b| b.size_bytes.cmp(&a.size_bytes));
        items
    }
}

/// Refresh all buckets concurrently using system `git.exe` (proxy-aware, zero libgit2 hang!).
pub async fn refresh_all_buckets(app: &AppHandle, provider: &ScoopProvider) -> OperationResult {
    let start = Instant::now();
    let proxy = provider.configured_proxy();
    let buckets = provider.list_buckets();

    emit_log(
        app,
        "info",
        &format!(
            "[refresh] 并发调用 git.exe 刷新 {} 个 Bucket（代理: {}）",
            buckets.len(),
            proxy.as_deref().unwrap_or("遵循系统/Git配置")
        ),
    );

    let mut handles = Vec::new();
    for b in buckets {
        let app_clone = app.clone();
        let proxy_clone = proxy.clone();
        handles.push(tokio::task::spawn_blocking(move || {
            let b_start = Instant::now();
            let res = run_git_pull_with_proxy(Path::new(&b.path), proxy_clone.as_deref());
            let elapsed = b_start.elapsed().as_secs_f32();
            match res {
                Ok(summary) => {
                    emit_log(
                        &app_clone,
                        "ok",
                        &format!("  ✓ {:<14} {:<8} ({:.1}s) {}", b.name, b.branch, elapsed, summary),
                    );
                    Ok(())
                }
                Err(e) => {
                    emit_log(
                        &app_clone,
                        "err",
                        &format!("  ✗ {:<14} 刷新失败 ({:.1}s): {}", b.name, elapsed, e),
                    );
                    Err(format!("{}: {}", b.name, e))
                }
            }
        }));
    }

    let mut errors = Vec::new();
    for h in handles {
        match h.await {
            Ok(Ok(())) => {}
            Ok(Err(e)) => errors.push(e),
            Err(e) => errors.push(e.to_string()),
        }
    }

    let duration_ms = start.elapsed().as_millis() as u64;
    if errors.is_empty() {
        emit_log(
            app,
            "ok",
            &format!("[refresh] 全部 Bucket 刷新完成，耗时 {:.1}s", duration_ms as f64 / 1000.0),
        );
        OperationResult {
            success: true,
            message: format!("全部 Bucket 刷新完成（{:.1}s）", duration_ms as f64 / 1000.0),
            duration_ms,
        }
    } else {
        OperationResult {
            success: false,
            message: format!("部分 Bucket 刷新失败: {}", errors.join("; ")),
            duration_ms,
        }
    }
}

/// Run a Scoop CLI command via pwsh/powershell with live streaming output and no console window flash.
pub async fn run_scoop_command(app: &AppHandle, args: Vec<String>) -> OperationResult {
    let start = Instant::now();
    let cmd_str = format!("scoop {}", args.join(" "));
    emit_log(app, "info", &format!("[exec] {}", cmd_str));

    let app_clone = app.clone();
    let cmd_for_run = cmd_str.clone();
    let result = tokio::task::spawn_blocking(move || {
        let shell = if which_exists("pwsh") {
            "pwsh"
        } else {
            "powershell"
        };

        let mut cmd = Command::new(shell);
        cmd.args(["-NoProfile", "-NonInteractive", "-Command", &cmd_for_run])
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        #[cfg(windows)]
        cmd.creation_flags(CREATE_NO_WINDOW);

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("无法启动 {}: {}", shell, e))?;

        let stdout = child.stdout.take();
        let stderr = child.stderr.take();

        let app_out = app_clone.clone();
        let t_out = std::thread::spawn(move || {
            if let Some(out) = stdout {
                stream_pipe_realtime(out, &app_out, "info");
            }
        });

        let app_err = app_clone.clone();
        let t_err = std::thread::spawn(move || {
            if let Some(err) = stderr {
                stream_pipe_realtime(err, &app_err, "warn");
            }
        });

        let status = child.wait().map_err(|e| e.to_string())?;
        let _ = t_out.join();
        let _ = t_err.join();
        emit_progress_clear(&app_clone);

        if status.success() {
            Ok(())
        } else {
            Err(format!("命令退出码: {:?}", status.code()))
        }
    })
    .await;

    let duration_ms = start.elapsed().as_millis() as u64;
    match result {
        Ok(Ok(())) => {
            emit_log(
                app,
                "ok",
                &format!("[done] {} ({:.1}s)", cmd_str, duration_ms as f64 / 1000.0),
            );
            OperationResult {
                success: true,
                message: format!("执行成功 ({:.1}s)", duration_ms as f64 / 1000.0),
                duration_ms,
            }
        }
        Ok(Err(e)) => {
            emit_log(app, "err", &format!("[fail] {}: {}", cmd_str, e));
            OperationResult {
                success: false,
                message: e,
                duration_ms,
            }
        }
        Err(e) => OperationResult {
            success: false,
            message: e.to_string(),
            duration_ms,
        },
    }
}

pub fn emit_log(app: &AppHandle, level: &str, message: &str) {
    let evt = LogEvent {
        time: Local::now().format("%H:%M:%S").to_string(),
        level: level.to_string(),
        message: message.to_string(),
    };
    let _ = app.emit("kscroop://log", evt);
}

pub fn emit_progress_clear(app: &AppHandle) {
    let _ = app.emit(
        "kscroop://progress",
        DownloadProgressEvent {
            active: false,
            percent: None,
            downloaded: String::new(),
            total: String::new(),
            speed: String::new(),
            eta: String::new(),
            raw: String::new(),
        },
    );
}

/// Reads child process stdout/stderr in small chunks, splitting on BOTH `\r` and `\n`
/// so aria2 / progress-bar updates emit in real time instead of buffering until `\n`.
fn stream_pipe_realtime<R: Read>(mut reader: R, app: &AppHandle, level: &str) {
    let mut buf = [0u8; 512];
    let mut pending: Vec<u8> = Vec::with_capacity(512);

    let handle_segment = |raw_bytes: &[u8]| {
        let text = String::from_utf8_lossy(raw_bytes);
        let clean = strip_ansi(&text).trim().to_string();
        if clean.is_empty() {
            return;
        }
        // Check if this segment is an aria2 live progress tick:
        // e.g. "Download: [#bd65a2 90MiB/370MiB(24%) CN:5 DL:12MiB ETA:22s]"
        if let Some(prog) = parse_aria2_progress(&clean) {
            let _ = app.emit("kscroop://progress", prog);
        } else {
            emit_log(app, level, &format!("  {}", clean));
        }
    };

    loop {
        match reader.read(&mut buf) {
            Ok(0) => {
                if !pending.is_empty() {
                    handle_segment(&pending);
                    pending.clear();
                }
                break;
            }
            Ok(n) => {
                for &b in &buf[..n] {
                    if b == b'\r' || b == b'\n' {
                        if !pending.is_empty() {
                            handle_segment(&pending);
                            pending.clear();
                        }
                    } else {
                        pending.push(b);
                    }
                }
            }
            Err(_) => break,
        }
    }
}

fn parse_aria2_progress(line: &str) -> Option<DownloadProgressEvent> {
    // Look for "[#" ... "]" produced by aria2c
    let start = line.find("[#")?;
    let rest = &line[start + 1..];
    let end = rest.find(']')?;
    let inner = &rest[..end];

    let mut downloaded = String::new();
    let mut total = String::new();
    let mut percent: Option<u8> = None;
    let mut speed = String::new();
    let mut eta = String::new();

    for token in inner.split_whitespace() {
        if token.contains('/') && token.contains('(') && token.contains("%)") {
            // e.g. "90MiB/370MiB(24%)"
            if let Some((sizes, pct_part)) = token.split_once('(') {
                if let Some((dl, tot)) = sizes.split_once('/') {
                    downloaded = dl.to_string();
                    total = tot.to_string();
                }
                if let Some(num) = pct_part.strip_suffix("%)") {
                    percent = num.parse::<u8>().ok();
                }
            }
        } else if token.contains('/') && downloaded.is_empty() {
            if let Some((dl, tot)) = token.split_once('/') {
                downloaded = dl.to_string();
                total = tot.to_string();
            }
        } else if let Some(dl_speed) = token.strip_prefix("DL:") {
            speed = format!("{}/s", dl_speed);
        } else if let Some(e) = token.strip_prefix("ETA:") {
            eta = e.to_string();
        }
    }

    Some(DownloadProgressEvent {
        active: true,
        percent,
        downloaded,
        total,
        speed,
        eta,
        raw: format!("[{}]", inner),
    })
}

/// Apply retention policy for one or all installed packages:
/// - Always keeps `current`
/// - Always keeps any version marked as `pinned` for that package
/// - Keeps the newest `effective_keep_count` unpinned old versions (sorted by date desc)
/// - Deletes excess unpinned old version directories directly on disk.
pub fn apply_retention_sync(
    app: &AppHandle,
    provider: &ScoopProvider,
    cfg: &RetentionSettings,
    only_pkg_names: Option<&[String]>,
) -> (usize, u64, Vec<String>) {
    let installed = provider.list_installed();
    let mut deleted_count = 0usize;
    let mut freed_bytes = 0u64;
    let mut errors = Vec::new();

    for pkg in installed {
        if let Some(filter) = only_pkg_names {
            if !filter.iter().any(|n| n.eq_ignore_ascii_case(&pkg.name)) {
                continue;
            }
        }
        let keep_n = settings::effective_keep_count(cfg, &pkg.name);
        // `versions` already has local_versions sorted newest-first
        let unpinned_old: Vec<&PackageVersion> = pkg
            .versions
            .iter()
            .filter(|v| v.status == "installed" && !v.pinned)
            .collect();

        if unpinned_old.len() <= keep_n {
            continue;
        }

        let to_delete = &unpinned_old[keep_n..];
        let app_dir = provider.apps_dir().join(&pkg.name);
        for ver in to_delete {
            let target = app_dir.join(&ver.version);
            if !target.is_dir() {
                continue;
            }
            emit_log(
                app,
                "info",
                &format!(
                    "[retention] {} 超出保留数 ({} 个未固定旧版)，删除 v{}",
                    pkg.name, keep_n, ver.version
                ),
            );
            match fs::remove_dir_all(&target) {
                Ok(()) => {
                    deleted_count += 1;
                    freed_bytes += ver.size_bytes;
                }
                Err(e) => {
                    let msg = format!("{} v{} 删除失败: {}", pkg.name, ver.version, e);
                    emit_log(app, "err", &format!("[retention] {}", msg));
                    errors.push(msg);
                }
            }
        }
    }

    (deleted_count, freed_bytes, errors)
}

/// Initialize & install Scoop via PowerShell using user-chosen directories, proxy, essentials & buckets.
pub async fn init_install_scoop(app: &AppHandle, opts: ScoopInitOptions) -> OperationResult {
    let start = Instant::now();
    emit_log(app, "info", "[init-scoop] 开始执行 Scoop 初始化安装脚本...");

    let mut script_lines: Vec<String> = Vec::new();
    script_lines.push("$ErrorActionPreference = 'Stop'".into());
    script_lines.push("Set-ExecutionPolicy -ExecutionPolicy RemoteSigned -Scope CurrentUser -Force".into());

    let proxy = opts.proxy.trim();
    if !proxy.is_empty() {
        let formatted = ScoopProvider::format_git_proxy(proxy);
        script_lines.push(format!("$env:HTTP_PROXY = '{}'", formatted.replace('\'', "''")));
        script_lines.push(format!("$env:HTTPS_PROXY = '{}'", formatted.replace('\'', "''")));
    }

    let installer_url = if opts.installer_url.trim().is_empty() {
        "https://get.scoop.sh".to_string()
    } else {
        opts.installer_url.trim().to_string()
    };

    let tmp_script = "$env:TEMP\\kscroop-install-scoop.ps1";
    script_lines.push(format!(
        "Invoke-RestMethod -Uri '{}' -OutFile \"{}\"",
        installer_url.replace('\'', "''"),
        tmp_script
    ));

    let mut invoke_parts = vec![format!("& \"{}\"", tmp_script)];
    if !opts.scoop_dir.trim().is_empty() {
        invoke_parts.push(format!("-ScoopDir '{}'", opts.scoop_dir.trim().replace('\'', "''")));
    }
    if !opts.scoop_global_dir.trim().is_empty() {
        invoke_parts.push(format!(
            "-ScoopGlobalDir '{}'",
            opts.scoop_global_dir.trim().replace('\'', "''")
        ));
    }
    if !opts.scoop_cache_dir.trim().is_empty() {
        invoke_parts.push(format!(
            "-ScoopCacheDir '{}'",
            opts.scoop_cache_dir.trim().replace('\'', "''")
        ));
    }
    if !proxy.is_empty() {
        invoke_parts.push(format!("-Proxy '{}'", proxy.replace('\'', "''")));
    }
    if opts.run_as_admin {
        invoke_parts.push("-RunAsAdmin".into());
    }
    script_lines.push(invoke_parts.join(" "));

    if !proxy.is_empty() {
        script_lines.push(format!("scoop config proxy '{}'", proxy.replace('\'', "''")));
    }
    script_lines.push(format!(
        "scoop config aria2-enabled {}",
        if opts.enable_aria2 { "true" } else { "false" }
    ));
    script_lines.push("scoop config aria2-warning-enabled false".into());

    for pkg in &opts.install_essentials {
        let p = pkg.trim();
        if !p.is_empty() {
            script_lines.push(format!("scoop install {}", p));
        }
    }
    for b in &opts.add_buckets {
        let bn = b.trim();
        if !bn.is_empty() {
            script_lines.push(format!("scoop bucket add {}", bn));
        }
    }

    let full_script = script_lines.join("; ");
    let app_clone = app.clone();

    let result = tokio::task::spawn_blocking(move || {
        let shell = if which_exists("pwsh") {
            "pwsh"
        } else {
            "powershell"
        };
        let mut cmd = Command::new(shell);
        cmd.args(["-NoProfile", "-NonInteractive", "-Command", &full_script])
            .stdout(Stdio::piped())
            .stderr(Stdio::piped());

        #[cfg(windows)]
        cmd.creation_flags(CREATE_NO_WINDOW);

        let mut child = cmd
            .spawn()
            .map_err(|e| format!("无法启动 {}: {}", shell, e))?;

        let stdout = child.stdout.take();
        let stderr = child.stderr.take();

        let app_out = app_clone.clone();
        let t_out = std::thread::spawn(move || {
            if let Some(out) = stdout {
                stream_pipe_realtime(out, &app_out, "info");
            }
        });

        let app_err = app_clone.clone();
        let t_err = std::thread::spawn(move || {
            if let Some(err) = stderr {
                stream_pipe_realtime(err, &app_err, "warn");
            }
        });

        let status = child.wait().map_err(|e| e.to_string())?;
        let _ = t_out.join();
        let _ = t_err.join();
        emit_progress_clear(&app_clone);

        if status.success() {
            Ok(())
        } else {
            Err(format!("初始化脚本退出码: {:?}", status.code()))
        }
    })
    .await;

    let duration_ms = start.elapsed().as_millis() as u64;
    match result {
        Ok(Ok(())) => {
            emit_log(
                app,
                "ok",
                &format!(
                    "[init-scoop] Scoop 初始化完成 ({:.1}s)",
                    duration_ms as f64 / 1000.0
                ),
            );
            OperationResult {
                success: true,
                message: format!("Scoop 初始化完成 ({:.1}s)", duration_ms as f64 / 1000.0),
                duration_ms,
            }
        }
        Ok(Err(e)) => {
            emit_log(app, "err", &format!("[init-scoop] {}", e));
            OperationResult {
                success: false,
                message: e,
                duration_ms,
            }
        }
        Err(e) => OperationResult {
            success: false,
            message: e.to_string(),
            duration_ms,
        },
    }
}

fn run_git_capture(dir: &Path, args: &[&str]) -> Option<String> {
    let mut cmd = Command::new("git");
    cmd.current_dir(dir).args(args);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    let out = cmd.output().ok()?;
    if !out.status.success() {
        return None;
    }
    Some(String::from_utf8_lossy(&out.stdout).trim().to_string())
}

fn run_git_pull_with_proxy(dir: &Path, proxy: Option<&str>) -> Result<String, String> {
    let mut cmd = Command::new("git");
    cmd.current_dir(dir);
    if let Some(p) = proxy {
        let formatted = ScoopProvider::format_git_proxy(p);
        cmd.arg("-c")
            .arg(format!("http.proxy={}", formatted))
            .arg("-c")
            .arg(format!("https.proxy={}", formatted));
    }
    cmd.args(["pull", "--ff-only", "--no-stat"]);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);

    let out = cmd
        .output()
        .map_err(|e| format!("无法执行 git.exe: {}", e))?;
    if out.status.success() {
        let text = String::from_utf8_lossy(&out.stdout).trim().to_string();
        let first_line = text.lines().next().unwrap_or("Already up to date.").to_string();
        Ok(first_line)
    } else {
        let err = String::from_utf8_lossy(&out.stderr).trim().to_string();
        Err(err.lines().next().unwrap_or("git pull 失败").to_string())
    }
}

fn which_exists(bin: &str) -> bool {
    let mut cmd = Command::new("where");
    cmd.arg(bin);
    #[cfg(windows)]
    cmd.creation_flags(CREATE_NO_WINDOW);
    cmd.output().map(|o| o.status.success()).unwrap_or(false)
}

fn strip_ansi(input: &str) -> String {
    let mut out = String::with_capacity(input.len());
    let mut chars = input.chars().peekable();
    while let Some(c) = chars.next() {
        if c == '\x1b' {
            if chars.peek() == Some(&'[') {
                chars.next();
                while let Some(&nc) = chars.peek() {
                    chars.next();
                    if ('@'..='~').contains(&nc) {
                        break;
                    }
                }
            }
        } else {
            out.push(c);
        }
    }
    out
}

fn read_first_json(dir: &Path, candidates: &[&str]) -> Value {
    for name in candidates {
        let p = dir.join(name);
        if let Ok(content) = fs::read_to_string(&p) {
            if let Ok(val) = serde_json::from_str::<Value>(&content) {
                return val;
            }
        }
    }
    Value::Null
}

fn extract_license(manifest: &Value) -> String {
    match manifest.get("license") {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Object(map)) => map
            .get("identifier")
            .and_then(|v| v.as_str())
            .unwrap_or("Unknown")
            .to_string(),
        _ => "—".to_string(),
    }
}

fn extract_notes(manifest: &Value) -> String {
    match manifest.get("notes") {
        Some(Value::String(s)) => s.clone(),
        Some(Value::Array(arr)) => arr
            .iter()
            .filter_map(|v| v.as_str())
            .collect::<Vec<_>>()
            .join("\n"),
        _ => String::new(),
    }
}

fn extract_depends(manifest: &Value) -> Vec<String> {
    match manifest.get("depends") {
        Some(Value::String(s)) => vec![s.clone()],
        Some(Value::Array(arr)) => arr
            .iter()
            .filter_map(|v| v.as_str().map(|s| s.to_string()))
            .collect(),
        _ => vec![],
    }
}

fn quick_dir_size(path: &Path, max_depth: usize) -> u64 {
    let mut total = 0u64;
    if let Ok(rd) = fs::read_dir(path) {
        for entry in rd.flatten() {
            let p = entry.path();
            if let Ok(meta) = entry.metadata() {
                if meta.is_file() {
                    total += meta.len();
                } else if meta.is_dir() && max_depth > 0 {
                    total += quick_dir_size(&p, max_depth - 1);
                }
            }
        }
    }
    total
}

fn infer_tags(name: &str, desc: &str) -> Vec<String> {
    let hay = format!("{} {}", name, desc).to_lowercase();
    let mut tags = Vec::new();
    let rules: &[(&str, &[&str])] = &[
        ("terminal", &["terminal", "shell", "prompt", "cli", "console", "tmux", "powershell"]),
        ("dev", &["git", "compiler", "runtime", "sdk", "python", "node", "rust", "go", "json", "code", "editor", "ide", "debug", "wasm"]),
        ("font", &["font", "nerd", "mono", "typeface", "glyph"]),
        ("network", &["proxy", "http", "curl", "download", "ssh", "dns", "vpn", "sync", "transfer"]),
        ("search", &["search", "finder", "grep", "fuzzy", "launcher", "index"]),
        ("productivity", &["note", "markdown", "screenshot", "clipboard", "window", "bar", "pdf", "reader", "archive", "zip"]),
        ("media", &["video", "audio", "image", "ffmpeg", "player", "music", "media"]),
    ];
    for (label, keywords) in rules {
        if keywords.iter().any(|k| hay.contains(k)) {
            tags.push((*label).to_string());
            if tags.len() >= 3 {
                break;
            }
        }
    }
    if tags.is_empty() {
        tags.push("utility".to_string());
    }
    tags
}
