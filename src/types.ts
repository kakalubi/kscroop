export interface RetentionSettings {
  defaultKeepVersions: number;
  perPackageKeep: Record<string, number>;
  pinnedVersions: Record<string, string[]>;
  autoCleanupAfterUpdate: boolean;
}

export interface ScoopConfigData {
  installed: boolean;
  scoopRoot: string;
  proxy: string;
  aria2Enabled: boolean;
  aria2WarningEnabled: boolean;
  scoopRepo: string;
  scoopBranch: string;
  noJunction: boolean;
}

export interface ScoopInitOptions {
  scoopDir: string;
  scoopGlobalDir: string;
  scoopCacheDir: string;
  installerUrl: string;
  proxy: string;
  runAsAdmin: boolean;
  enableAria2: boolean;
  installEssentials: string[];
  addBuckets: string[];
}

export interface ProxyStatus {
  configured: string | null;
  reachable: boolean;
  latencyMs: number | null;
  aria2Enabled: boolean;
  scoopRoot: string;
  lastUpdate: string | null;
}

export interface BucketInfo {
  id: string;
  name: string;
  remoteUrl: string;
  branch: string;
  lastCommitTime: string;
  manifestCount: number;
  installedCount: number;
  updateCount: number;
  path: string;
}

export interface PackageVersion {
  version: string;
  status: "available" | "current" | "installed";
  date: string;
  sizeBytes: number;
  source: string;
  note: string;
  pinned: boolean;
}

export interface AlternateBucket {
  bucket: string;
  version: string;
}

export interface InstalledPackage {
  id: string;
  provider: string;
  bucket: string;
  name: string;
  current: string;
  latest: string;
  hasUpdate: boolean;
  held: boolean;
  sizeBytes: number;
  description: string;
  homepage: string;
  license: string;
  installPath: string;
  notes: string;
  depends: string[];
  versions: PackageVersion[];
  availableBuckets: AlternateBucket[];
}

export interface CatalogPackage {
  id: string;
  bucket: string;
  name: string;
  version: string;
  description: string;
  homepage: string;
  license: string;
  installed: boolean;
  currentVersion: string | null;
  hasUpdate: boolean;
  held: boolean;
  tags: string[];
}

export interface HistoryEntry {
  id: string;
  pkgId: string;
  name: string;
  bucket: string;
  version: string;
  action: string;
  time: string;
  durationMs: number;
  method: string;
  status: "ok" | "fail";
  message: string;
}

export interface CleanupItem {
  id: string;
  kind: "old_version" | "cache";
  label: string;
  pkgName: string | null;
  sizeBytes: number;
  path: string;
}

export interface WorkspaceSnapshot {
  proxy: ProxyStatus;
  scoopConfig: ScoopConfigData;
  retention: RetentionSettings;
  buckets: BucketInfo[];
  packages: InstalledPackage[];
  history: HistoryEntry[];
  cleanupItems: CleanupItem[];
}

export interface LogEvent {
  time: string;
  level: "info" | "ok" | "warn" | "err";
  message: string;
}

export interface DownloadProgressEvent {
  active: boolean;
  percent: number | null;
  downloaded: string;
  total: string;
  speed: string;
  eta: string;
  raw: string;
}

export interface CustomLocalePack {
  code: string;
  name: string;
  path: string;
  messages: Record<string, string>;
}

export interface OperationResult {
  success: boolean;
  message: string;
  durationMs: number;
}
