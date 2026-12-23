import { invoke } from "@tauri-apps/api/core";
import { listen, type UnlistenFn } from "@tauri-apps/api/event";
import { openPath, openUrl } from "@tauri-apps/plugin-opener";
import type {
  CatalogPackage,
  CustomLocalePack,
  DownloadProgressEvent,
  LogEvent,
  OperationResult,
  ProxyStatus,
  RetentionSettings,
  ScoopConfigData,
  ScoopInitOptions,
  WorkspaceSnapshot,
} from "./types";

export const api = {
  getWorkspace: () => invoke<WorkspaceSnapshot>("get_workspace"),
  probeProxy: () => invoke<ProxyStatus>("probe_proxy"),
  browseBucket: (bucketName: string) =>
    invoke<CatalogPackage[]>("browse_bucket", { bucketName }),
  refreshBuckets: () => invoke<OperationResult>("refresh_buckets"),
  addBucket: (name: string, url: string) =>
    invoke<OperationResult>("add_bucket", { name, url }),
  updateBucket: (oldName: string, newName: string, newUrl: string, newBranch: string) =>
    invoke<OperationResult>("update_bucket", { oldName, newName, newUrl, newBranch }),
  removeBucket: (name: string) =>
    invoke<OperationResult>("remove_bucket", { name }),
  installPackage: (bucket: string, name: string, version: string) =>
    invoke<OperationResult>("install_package", { bucket, name, version }),
  updatePackage: (bucket: string, name: string, targetVersion: string) =>
    invoke<OperationResult>("update_package", { bucket, name, targetVersion }),
  updatePackagesBatch: (names: string[]) =>
    invoke<OperationResult>("update_packages_batch", { names }),
  switchPackageVersion: (bucket: string, name: string, version: string) =>
    invoke<OperationResult>("switch_package_version", { bucket, name, version }),
  deletePackageVersion: (bucket: string, name: string, version: string) =>
    invoke<OperationResult>("delete_package_version", { bucket, name, version }),
  switchPackageBucket: (name: string, fromBucket: string, toBucket: string) =>
    invoke<OperationResult>("switch_package_bucket", { name, fromBucket, toBucket }),
  toggleHoldPackage: (name: string, hold: boolean) =>
    invoke<OperationResult>("toggle_hold_package", { name, hold }),
  uninstallPackage: (bucket: string, name: string, version: string) =>
    invoke<OperationResult>("uninstall_package", { bucket, name, version }),
  cleanupSelected: (pkgNames: string[], clearCache: boolean) =>
    invoke<OperationResult>("cleanup_selected", { pkgNames, clearCache }),
  saveScoopConfig: (config: ScoopConfigData) =>
    invoke<OperationResult>("save_scoop_config", { config }),
  initializeScoop: (options: ScoopInitOptions) =>
    invoke<OperationResult>("initialize_scoop", { options }),
  saveRetentionSettings: (retention: RetentionSettings) =>
    invoke<RetentionSettings>("save_retention_settings", { retention }),
  setPackageKeepVersions: (pkgName: string, keepCount: number | null) =>
    invoke<RetentionSettings>("set_package_keep_versions", { pkgName, keepCount }),
  togglePinVersion: (pkgName: string, version: string) =>
    invoke<RetentionSettings>("toggle_pin_version", { pkgName, version }),
  applyRetentionCleanup: (pkgName: string | null) =>
    invoke<OperationResult>("apply_retention_cleanup", { pkgName }),
  listCustomLocales: () => invoke<CustomLocalePack[]>("list_custom_locales"),
  exportLocaleTemplate: (templateJson: string) =>
    invoke<string>("export_locale_template", { templateJson }),
  openExternal: (url: string) => openUrl(url),
  openFolder: (path: string) => openPath(path),
  onLog: (cb: (event: LogEvent) => void): Promise<UnlistenFn> =>
    listen<LogEvent>("kscroop://log", (e) => cb(e.payload)),
  onProgress: (cb: (event: DownloadProgressEvent) => void): Promise<UnlistenFn> =>
    listen<DownloadProgressEvent>("kscroop://progress", (e) => cb(e.payload)),
};

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return "—";
  const units = ["B", "KB", "MB", "GB"];
  let val = bytes;
  let idx = 0;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx++;
  }
  return `${val.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

export function formatDuration(ms: number): string {
  if (!ms || ms <= 0) return "—";
  if (ms < 1000) return `${ms}ms`;
  return `${(ms / 1000).toFixed(1)}s`;
}
