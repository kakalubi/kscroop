mod history;
mod models;
mod providers;
mod settings;

use models::{
    CatalogPackage, CustomLocalePack, HistoryEntry, OperationResult, ProxyStatus,
    RetentionSettings, ScoopConfigData, ScoopInitOptions, WorkspaceSnapshot,
};
use providers::scoop::{
    apply_retention_sync, emit_log, init_install_scoop, refresh_all_buckets, run_scoop_command,
    ScoopProvider,
};
use providers::PackageProvider;
use tauri::AppHandle;

#[tauri::command]
async fn get_workspace() -> Result<WorkspaceSnapshot, String> {
    tokio::task::spawn_blocking(|| {
        let provider = ScoopProvider::new();
        let proxy = provider.probe_proxy();
        let scoop_config = provider.get_scoop_config_data();
        let retention = settings::load_settings();
        let mut buckets = provider.list_buckets();
        let packages = provider.list_installed();

        for b in &mut buckets {
            b.installed_count = packages.iter().filter(|p| p.bucket == b.name).count();
            b.update_count = packages
                .iter()
                .filter(|p| p.bucket == b.name && p.has_update)
                .count();
        }

        let history = history::load_history(&packages);
        let cleanup_items = provider.scan_cleanup();

        WorkspaceSnapshot {
            proxy,
            scoop_config,
            retention,
            buckets,
            packages,
            history,
            cleanup_items,
        }
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
async fn probe_proxy() -> Result<ProxyStatus, String> {
    tokio::task::spawn_blocking(|| ScoopProvider::new().probe_proxy())
        .await
        .map_err(|e| e.to_string())
}

#[tauri::command]
async fn browse_bucket(bucket_name: String) -> Result<Vec<CatalogPackage>, String> {
    tokio::task::spawn_blocking(move || ScoopProvider::new().browse_bucket(&bucket_name))
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn refresh_buckets(app: AppHandle) -> Result<OperationResult, String> {
    let provider = ScoopProvider::new();
    Ok(refresh_all_buckets(&app, &provider).await)
}

#[tauri::command]
async fn add_bucket(app: AppHandle, name: String, url: String) -> Result<OperationResult, String> {
    let clean_name = name.trim().to_string();
    let clean_url = url.trim().to_string();
    if clean_name.is_empty() || clean_url.is_empty() {
        return Err("Bucket 名称和 Git 仓库地址不能为空".to_string());
    }
    let res = run_scoop_command(
        &app,
        vec![
            "bucket".into(),
            "add".into(),
            clean_name.clone(),
            clean_url.clone(),
        ],
    )
    .await;
    Ok(res)
}

#[tauri::command]
async fn remove_bucket(app: AppHandle, name: String) -> Result<OperationResult, String> {
    let res = run_scoop_command(&app, vec!["bucket".into(), "rm".into(), name]).await;
    Ok(res)
}

#[tauri::command]
async fn install_package(
    app: AppHandle,
    bucket: String,
    name: String,
    version: String,
) -> Result<OperationResult, String> {
    let target = format!("{}/{}", bucket, name);
    let res = run_scoop_command(&app, vec!["install".into(), target.clone()]).await;
    let entry = history::make_history_entry(
        &target,
        &name,
        &bucket,
        &version,
        "install",
        res.duration_ms,
        "scoop + aria2",
        res.success,
        &res.message,
    );
    history::append_history(entry);
    Ok(res)
}

#[tauri::command]
async fn update_package(
    app: AppHandle,
    bucket: String,
    name: String,
    target_version: String,
) -> Result<OperationResult, String> {
    let res = run_scoop_command(&app, vec!["update".into(), name.clone()]).await;
    let entry = history::make_history_entry(
        &format!("{}/{}", bucket, name),
        &name,
        &bucket,
        &target_version,
        "update",
        res.duration_ms,
        "scoop + aria2",
        res.success,
        &res.message,
    );
    history::append_history(entry);
    if res.success {
        let cfg = settings::load_settings();
        if cfg.auto_cleanup_after_update {
            let app_clone = app.clone();
            let target = vec![name.clone()];
            let _ = tokio::task::spawn_blocking(move || {
                let provider = ScoopProvider::new();
                apply_retention_sync(&app_clone, &provider, &cfg, Some(&target));
            })
            .await;
        }
    }
    Ok(res)
}

#[tauri::command]
async fn update_packages_batch(
    app: AppHandle,
    names: Vec<String>,
) -> Result<OperationResult, String> {
    if names.is_empty() {
        return Ok(OperationResult {
            success: true,
            message: "没有需要更新的软件".into(),
            duration_ms: 0,
        });
    }
    let mut args = vec!["update".to_string()];
    args.extend(names.iter().cloned());
    let res = run_scoop_command(&app, args).await;
    let entry = history::make_history_entry(
        "batch",
        &format!("批量更新 ({} 项)", names.len()),
        "all",
        "—",
        "update",
        res.duration_ms,
        "scoop + aria2",
        res.success,
        &names.join(", "),
    );
    history::append_history(entry);
    if res.success {
        let cfg = settings::load_settings();
        if cfg.auto_cleanup_after_update {
            let app_clone = app.clone();
            let targets = names.clone();
            let _ = tokio::task::spawn_blocking(move || {
                let provider = ScoopProvider::new();
                apply_retention_sync(&app_clone, &provider, &cfg, Some(&targets));
            })
            .await;
        }
    }
    Ok(res)
}

#[tauri::command]
async fn switch_package_version(
    app: AppHandle,
    bucket: String,
    name: String,
    version: String,
) -> Result<OperationResult, String> {
    let spec = format!("{}@{}", name, version);
    let res = run_scoop_command(&app, vec!["reset".into(), spec]).await;
    let entry = history::make_history_entry(
        &format!("{}/{}", bucket, name),
        &name,
        &bucket,
        &version,
        "switch",
        res.duration_ms,
        "scoop reset",
        res.success,
        &res.message,
    );
    history::append_history(entry);
    Ok(res)
}

#[tauri::command]
async fn delete_package_version(
    app: AppHandle,
    bucket: String,
    name: String,
    version: String,
) -> Result<OperationResult, String> {
    if name.contains(['/', '\\']) || version.contains(['/', '\\']) || version == "current" || version.contains("..") {
        return Err("无效的版本路径".to_string());
    }
    let start = std::time::Instant::now();
    let app_clone = app.clone();
    let name_clone = name.clone();
    let version_clone = version.clone();
    let result = tokio::task::spawn_blocking(move || {
        let provider = ScoopProvider::new();
        let app_dir = provider.apps_dir().join(&name_clone);
        let target_dir = app_dir.join(&version_clone);
        if !target_dir.is_dir() {
            return Err(format!("历史版本目录不存在: {}", target_dir.display()));
        }
        // Safety check: refuse to delete the currently active version
        let current_link = app_dir.join("current");
        if let Ok(resolved) = std::fs::read_link(&current_link) {
            if resolved.file_name().and_then(|f| f.to_str()) == Some(version_clone.as_str()) {
                return Err("不能删除当前正在激活使用的版本".to_string());
            }
        }
        emit_log(
            &app_clone,
            "info",
            &format!("[cleanup] 正在删除历史版本目录 {}", target_dir.display()),
        );
        std::fs::remove_dir_all(&target_dir)
            .map_err(|e| format!("删除失败（请确认无程序占用该目录）: {}", e))?;
        emit_log(
            &app_clone,
            "ok",
            &format!("[cleanup] 已删除 {} v{}", name_clone, version_clone),
        );
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?;

    let duration_ms = start.elapsed().as_millis() as u64;
    let (success, message) = match result {
        Ok(()) => (true, format!("已删除历史版本 v{}", version)),
        Err(e) => {
            emit_log(&app, "err", &format!("[cleanup] {}", e));
            (false, e)
        }
    };
    let entry = history::make_history_entry(
        &format!("{}/{}", bucket, name),
        &name,
        &bucket,
        &version,
        "delete_version",
        duration_ms,
        "local fs",
        success,
        &message,
    );
    history::append_history(entry);
    Ok(OperationResult {
        success,
        message,
        duration_ms,
    })
}

#[tauri::command]
async fn switch_package_bucket(
    app: AppHandle,
    name: String,
    from_bucket: String,
    to_bucket: String,
) -> Result<OperationResult, String> {
    if name.contains(['/', '\\']) || to_bucket.contains(['/', '\\']) || to_bucket.trim().is_empty() {
        return Err("无效的软件名或 Bucket 名称".to_string());
    }
    let start = std::time::Instant::now();
    let app_clone = app.clone();
    let name_clone = name.clone();
    let from_clone = from_bucket.clone();
    let to_clone = to_bucket.clone();

    let result = tokio::task::spawn_blocking(move || {
        let provider = ScoopProvider::new();
        let current_dir = provider.apps_dir().join(&name_clone).join("current");
        if !current_dir.is_dir() {
            return Err(format!("未找到已安装的软件目录: {}", current_dir.display()));
        }
        // Verify the target bucket actually has a manifest for this app
        let bucket_dir = provider.buckets_dir().join(&to_clone);
        let manifest_in_sub = bucket_dir.join("bucket").join(format!("{}.json", name_clone));
        let manifest_in_root = bucket_dir.join(format!("{}.json", name_clone));
        if !manifest_in_sub.is_file() && !manifest_in_root.is_file() {
            return Err(format!("目标 Bucket '{}' 中不存在 {}.json", to_clone, name_clone));
        }

        // Update whichever install metadata file exists (scoop-install.json or install.json)
        let target_file = if current_dir.join("scoop-install.json").is_file() {
            current_dir.join("scoop-install.json")
        } else if current_dir.join("install.json").is_file() {
            current_dir.join("install.json")
        } else {
            return Err("未找到 scoop-install.json 或 install.json".to_string());
        };

        let raw = std::fs::read_to_string(&target_file)
            .map_err(|e| format!("读取 {} 失败: {}", target_file.display(), e))?;
        let mut json: serde_json::Value = serde_json::from_str(&raw)
            .map_err(|e| format!("解析 install 元数据失败: {}", e))?;

        if let Some(obj) = json.as_object_mut() {
            obj.insert("bucket".to_string(), serde_json::Value::String(to_clone.clone()));
        } else {
            return Err("install 元数据格式不是 JSON 对象".to_string());
        }

        let updated = serde_json::to_string_pretty(&json).map_err(|e| e.to_string())?;
        std::fs::write(&target_file, updated)
            .map_err(|e| format!("写入 {} 失败: {}", target_file.display(), e))?;

        emit_log(
            &app_clone,
            "ok",
            &format!(
                "[bucket] 已无损切换 {} 来源 Bucket: {} -> {}（未改动 persist 与现有文件）",
                name_clone, from_clone, to_clone
            ),
        );
        Ok(())
    })
    .await
    .map_err(|e| e.to_string())?;

    let duration_ms = start.elapsed().as_millis() as u64;
    let (success, message) = match result {
        Ok(()) => (true, format!("已切换来源至 {}", to_bucket)),
        Err(e) => {
            emit_log(&app, "err", &format!("[bucket] 切换失败: {}", e));
            (false, e)
        }
    };
    let entry = history::make_history_entry(
        &format!("{}/{}", to_bucket, name),
        &name,
        &to_bucket,
        "—",
        "switch_bucket",
        duration_ms,
        "local metadata",
        success,
        &format!("{} -> {}", from_bucket, to_bucket),
    );
    history::append_history(entry);
    Ok(OperationResult {
        success,
        message,
        duration_ms,
    })
}

#[tauri::command]
async fn toggle_hold_package(
    app: AppHandle,
    name: String,
    hold: bool,
) -> Result<OperationResult, String> {
    let verb = if hold { "hold" } else { "unhold" };
    Ok(run_scoop_command(&app, vec![verb.into(), name]).await)
}

#[tauri::command]
async fn uninstall_package(
    app: AppHandle,
    bucket: String,
    name: String,
    version: String,
) -> Result<OperationResult, String> {
    let res = run_scoop_command(&app, vec!["uninstall".into(), name.clone()]).await;
    let entry = history::make_history_entry(
        &format!("{}/{}", bucket, name),
        &name,
        &bucket,
        &version,
        "uninstall",
        res.duration_ms,
        "scoop",
        res.success,
        &res.message,
    );
    history::append_history(entry);
    Ok(res)
}

#[tauri::command]
async fn cleanup_selected(
    app: AppHandle,
    pkg_names: Vec<String>,
    clear_cache: bool,
) -> Result<OperationResult, String> {
    let mut last_res = OperationResult {
        success: true,
        message: "清理完成".into(),
        duration_ms: 0,
    };

    if !pkg_names.is_empty() {
        let mut args = vec!["cleanup".to_string()];
        args.extend(pkg_names);
        last_res = run_scoop_command(&app, args).await;
    }

    if clear_cache {
        let cache_res = run_scoop_command(&app, vec!["cache".into(), "rm".into(), "*".into()]).await;
        last_res.duration_ms += cache_res.duration_ms;
        last_res.success = last_res.success && cache_res.success;
    }

    emit_log(&app, "ok", "[cleanup] 所选旧版本与缓存清理任务已结束");
    Ok(last_res)
}

#[tauri::command]
async fn save_scoop_config(app: AppHandle, config: ScoopConfigData) -> Result<OperationResult, String> {
    let start = std::time::Instant::now();
    tokio::task::spawn_blocking(move || ScoopProvider::new().save_scoop_config_data(&config))
        .await
        .map_err(|e| e.to_string())??;
    emit_log(&app, "ok", "[config] 已保存 Scoop config.json 配置");
    Ok(OperationResult {
        success: true,
        message: "Scoop 配置已保存".into(),
        duration_ms: start.elapsed().as_millis() as u64,
    })
}

#[tauri::command]
async fn initialize_scoop(app: AppHandle, options: ScoopInitOptions) -> Result<OperationResult, String> {
    Ok(init_install_scoop(&app, options).await)
}

#[tauri::command]
async fn save_retention_settings(
    app: AppHandle,
    retention: RetentionSettings,
) -> Result<RetentionSettings, String> {
    let saved = retention.clone();
    tokio::task::spawn_blocking(move || settings::save_settings(&retention))
        .await
        .map_err(|e| e.to_string())?;
    emit_log(
        &app,
        "ok",
        &format!(
            "[retention] 已保存版本保留策略（全局默认保留 {} 个旧版本，更新后自动清理: {}）",
            saved.default_keep_versions,
            if saved.auto_cleanup_after_update { "开启" } else { "关闭" }
        ),
    );
    Ok(saved)
}

#[tauri::command]
async fn set_package_keep_versions(
    app: AppHandle,
    pkg_name: String,
    keep_count: Option<usize>,
) -> Result<RetentionSettings, String> {
    let key = pkg_name.to_lowercase();
    let mut cfg = settings::load_settings();
    match keep_count {
        Some(n) => {
            cfg.per_package_keep.insert(key, n);
            emit_log(
                &app,
                "info",
                &format!("[retention] 已为 {} 单独设置保留 {} 个未固定旧版本", pkg_name, n),
            );
        }
        None => {
            cfg.per_package_keep.remove(&key);
            emit_log(
                &app,
                "info",
                &format!("[retention] {} 已恢复跟随全局保留策略", pkg_name),
            );
        }
    }
    let saved = cfg.clone();
    tokio::task::spawn_blocking(move || settings::save_settings(&cfg))
        .await
        .map_err(|e| e.to_string())?;
    Ok(saved)
}

#[tauri::command]
async fn toggle_pin_version(
    app: AppHandle,
    pkg_name: String,
    version: String,
) -> Result<RetentionSettings, String> {
    let key = pkg_name.to_lowercase();
    let mut cfg = settings::load_settings();
    let list = cfg.pinned_versions.entry(key).or_default();
    let now_pinned = if let Some(pos) = list.iter().position(|v| v == &version) {
        list.remove(pos);
        false
    } else {
        list.push(version.clone());
        true
    };
    if list.is_empty() {
        cfg.pinned_versions.remove(&pkg_name.to_lowercase());
    }
    let saved = cfg.clone();
    tokio::task::spawn_blocking(move || settings::save_settings(&cfg))
        .await
        .map_err(|e| e.to_string())?;
    emit_log(
        &app,
        "ok",
        &format!(
            "[retention] {} v{} {}",
            pkg_name,
            version,
            if now_pinned {
                "已设为固定保留（不会被自动清理）"
            } else {
                "已取消固定保留"
            }
        ),
    );
    Ok(saved)
}

#[tauri::command]
async fn apply_retention_cleanup(
    app: AppHandle,
    pkg_name: Option<String>,
) -> Result<OperationResult, String> {
    let start = std::time::Instant::now();
    let cfg = settings::load_settings();
    let app_clone = app.clone();
    let filter = pkg_name.clone().map(|n| vec![n]);

    let (deleted, freed_bytes, errors) = tokio::task::spawn_blocking(move || {
        let provider = ScoopProvider::new();
        apply_retention_sync(&app_clone, &provider, &cfg, filter.as_deref())
    })
    .await
    .map_err(|e| e.to_string())?;

    let duration_ms = start.elapsed().as_millis() as u64;
    let mb = freed_bytes as f64 / (1024.0 * 1024.0);
    let msg = if deleted == 0 && errors.is_empty() {
        "所有未固定旧版本均在保留配额内，无需清理".to_string()
    } else if errors.is_empty() {
        format!("按策略清理了 {} 个多余旧版本（释放 {:.1} MB）", deleted, mb)
    } else {
        format!("清理 {} 个，失败 {} 个: {}", deleted, errors.len(), errors.join("; "))
    };
    emit_log(&app, if errors.is_empty() { "ok" } else { "warn" }, &format!("[retention] {}", msg));
    Ok(OperationResult {
        success: errors.is_empty(),
        message: msg,
        duration_ms,
    })
}

#[tauri::command]
async fn list_custom_locales() -> Result<Vec<CustomLocalePack>, String> {
    tokio::task::spawn_blocking(|| {
        let dir = settings::app_config_dir().join("locales");
        let _ = std::fs::create_dir_all(&dir);
        let Ok(rd) = std::fs::read_dir(&dir) else {
            return vec![];
        };
        let mut packs = Vec::new();
        for entry in rd.flatten() {
            let p = entry.path();
            if !p.is_file()
                || !p
                    .extension()
                    .and_then(|x| x.to_str())
                    .is_some_and(|e| e.eq_ignore_ascii_case("json"))
            {
                continue;
            }
            let Some(stem) = p.file_stem().and_then(|s| s.to_str()) else {
                continue;
            };
            if stem.starts_with('_') {
                continue;
            }
            if let Ok(raw) = std::fs::read_to_string(&p) {
                if let Ok(val) = serde_json::from_str::<serde_json::Value>(&raw) {
                    if let Some(obj) = val.as_object() {
                        let name = obj
                            .get("_name")
                            .and_then(|v| v.as_str())
                            .unwrap_or(stem)
                            .to_string();
                        let mut messages = std::collections::HashMap::new();
                        for (k, v) in obj {
                            if k != "_name" {
                                if let Some(s) = v.as_str() {
                                    messages.insert(k.clone(), s.to_string());
                                }
                            }
                        }
                        packs.push(CustomLocalePack {
                            code: stem.to_string(),
                            name,
                            path: p.to_string_lossy().to_string(),
                            messages,
                        });
                    }
                }
            }
        }
        packs.sort_by(|a, b| a.code.cmp(&b.code));
        packs
    })
    .await
    .map_err(|e| e.to_string())
}

#[tauri::command]
async fn export_locale_template(
    app: AppHandle,
    template_json: String,
) -> Result<String, String> {
    let dir = settings::app_config_dir().join("locales");
    std::fs::create_dir_all(&dir).map_err(|e| e.to_string())?;
    let template_path = dir.join("_template.json");
    std::fs::write(&template_path, template_json).map_err(|e| e.to_string())?;
    emit_log(
        &app,
        "ok",
        &format!(
            "[i18n] 已导出语言模板到 {}（复制改名为如 fr.json 后点热重载即可生效）",
            template_path.display()
        ),
    );
    Ok(dir.to_string_lossy().to_string())
}

#[tauri::command]
async fn get_history() -> Result<Vec<HistoryEntry>, String> {
    tokio::task::spawn_blocking(|| {
        let packages = ScoopProvider::new().list_installed();
        history::load_history(&packages)
    })
    .await
    .map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![
            get_workspace,
            probe_proxy,
            browse_bucket,
            refresh_buckets,
            add_bucket,
            remove_bucket,
            install_package,
            update_package,
            update_packages_batch,
            switch_package_version,
            delete_package_version,
            switch_package_bucket,
            toggle_hold_package,
            uninstall_package,
            cleanup_selected,
            save_scoop_config,
            initialize_scoop,
            save_retention_settings,
            set_package_keep_versions,
            toggle_pin_version,
            apply_retention_cleanup,
            list_custom_locales,
            export_locale_template,
            get_history,
        ])
        .run(tauri::generate_context!())
        .expect("error while running kscroop");
}
