import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeftRight,
  ArrowUpCircle,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  ExternalLink,
  FolderGit2,
  FolderOpen,
  GitBranch,
  Globe,
  History,
  Layers,
  Lock,
  Moon,
  Pencil,
  Pin,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Settings,
  Sparkles,
  Sun,
  Terminal,
  Trash2,
  Unlock,
  Wifi,
  WifiOff,
  X,
} from "lucide-react";
import { api, formatBytes, formatDuration } from "./api";
import { BUILTIN_LOCALES, MESSAGES, buildLocaleTemplateJson, type BuiltinLocale } from "./i18n";
import type {
  BucketInfo,
  CatalogPackage,
  CustomLocalePack,
  DownloadProgressEvent,
  InstalledPackage,
  LogEvent,
  RetentionSettings,
  ScoopConfigData,
  ScoopInitOptions,
  WorkspaceSnapshot,
} from "./types";

type ViewKind = "updates" | "history" | "cleanup" | "package" | "bucket" | "settings";
type DetailTab = "versions" | "history" | "info";
type SettingsTab = "retention" | "config" | "init" | "locale";
type TreeFilter = "all" | "update" | "held";

const BUCKET_PRESETS = [
  { name: "versions", url: "https://github.com/ScoopInstaller/Versions" },
  { name: "java", url: "https://github.com/ScoopInstaller/Java" },
  { name: "nonportable", url: "https://github.com/ScoopInstaller/Nonportable" },
  { name: "games", url: "https://github.com/Calinou/scoop-games" },
];

export default function App() {
  const [snapshot, setSnapshot] = useState<WorkspaceSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [busyMsg, setBusyMsg] = useState<string | null>(null);
  const [dark, setDark] = useState<boolean>(() => {
    try {
      return localStorage.getItem("kscroop.theme") !== "light";
    } catch {
      return true;
    }
  });

  const [view, setView] = useState<ViewKind>("updates");
  const [selectedPkgId, setSelectedPkgId] = useState<string | null>(null);
  const [selectedBucketId, setSelectedBucketId] = useState<string | null>(null);
  const [detailTab, setDetailTab] = useState<DetailTab>("versions");

  const [treeFilter, setTreeFilter] = useState<TreeFilter>("all");
  const [treeSearch, setTreeSearch] = useState("");
  const [expandedBuckets, setExpandedBuckets] = useState<Set<string>>(new Set());

  // Bucket catalog state & pagination
  const [catalog, setCatalog] = useState<CatalogPackage[]>([]);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [bucketSearch, setBucketSearch] = useState("");
  const [bucketTag, setBucketTag] = useState("all");
  const [bucketStatus, setBucketStatus] = useState<"all" | "available" | "installed" | "update">("all");
  const [catalogPage, setCatalogPage] = useState(1);
  const [catalogPageSize, setCatalogPageSize] = useState<number>(() => {
    try {
      const v = Number(localStorage.getItem("kscroop.catalogPageSize"));
      return [5, 10, 20, 50, 100].includes(v) ? v : 10;
    } catch {
      return 10;
    }
  });

  // Batch selection & history pagination
  const [selectedUpdates, setSelectedUpdates] = useState<Set<string>>(new Set());
  const [selectedCleanup, setSelectedCleanup] = useState<Set<string>>(new Set());
  const [historySearch, setHistorySearch] = useState("");
  const [historyPage, setHistoryPage] = useState(1);
  const [historyPageSize, setHistoryPageSize] = useState<number>(() => {
    try {
      const v = Number(localStorage.getItem("kscroop.historyPageSize"));
      return [5, 10, 20, 50, 100].includes(v) ? v : 10;
    } catch {
      return 10;
    }
  });

  // Resizable panes (persisted)
  const [sidebarWidth, setSidebarWidth] = useState<number>(() => {
    try {
      const v = Number(localStorage.getItem("kscroop.sidebarWidth"));
      return v >= 210 && v <= 480 ? v : 292;
    } catch {
      return 292;
    }
  });
  const [consoleHeight, setConsoleHeight] = useState<number>(() => {
    try {
      const v = Number(localStorage.getItem("kscroop.consoleHeight"));
      return v >= 110 && v <= 460 ? v : 192;
    } catch {
      return 192;
    }
  });
  const [draggingPane, setDraggingPane] = useState<"sidebar" | "console" | null>(null);

  // Add / Edit / Delete bucket modals
  const [addModalOpen, setAddModalOpen] = useState(false);
  const [newBucketName, setNewBucketName] = useState("");
  const [newBucketUrl, setNewBucketUrl] = useState("");
  const [editBucketTarget, setEditBucketTarget] = useState<BucketInfo | null>(null);
  const [editBucketName, setEditBucketName] = useState("");
  const [editBucketUrl, setEditBucketUrl] = useState("");
  const [editBucketBranch, setEditBucketBranch] = useState("");
  const [deleteBucketTarget, setDeleteBucketTarget] = useState<BucketInfo | null>(null);

  // Settings & Scoop Init state
  const [settingsTab, setSettingsTab] = useState<SettingsTab>("retention");
  const [scoopCfgDraft, setScoopCfgDraft] = useState<ScoopConfigData | null>(null);
  const [retentionDraft, setRetentionDraft] = useState<RetentionSettings | null>(null);
  const [initOpts, setInitOpts] = useState<ScoopInitOptions>({
    scoopDir: "",
    scoopGlobalDir: "",
    scoopCacheDir: "",
    installerUrl: "https://get.scoop.sh",
    proxy: "",
    runAsAdmin: false,
    enableAria2: true,
    installEssentials: ["git", "7zip", "aria2"],
    addBuckets: ["extras", "versions"],
  });

  // Console, live progress & toast
  const [consoleOpen, setConsoleOpen] = useState(false);
  const [logs, setLogs] = useState<LogEvent[]>([]);
  const [progress, setProgress] = useState<DownloadProgressEvent | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const consoleEndRef = useRef<HTMLDivElement>(null);
  const toastTimerRef = useRef<number | null>(null);

  // i18n (built-in zh-CN / en / ja + hot-reloadable custom JSON packs)
  const [locale, setLocale] = useState<string>(() => {
    try {
      return localStorage.getItem("kscroop.locale") || "zh-CN";
    } catch {
      return "zh-CN";
    }
  });
  const [customLocales, setCustomLocales] = useState<CustomLocalePack[]>([]);

  const reloadCustomLocales = useCallback(async (notify = false) => {
    try {
      const packs = await api.listCustomLocales();
      setCustomLocales(packs);
      if (notify) showToast(`已热重载 ${packs.length} 个自定义语言包`);
    } catch {
      // ignore
    }
  }, []);

  const t = useCallback(
    (key: string, vars?: Record<string, string | number>): string => {
      const custom = customLocales.find((c) => c.code === locale);
      const builtin = MESSAGES[locale as BuiltinLocale];
      let text =
        custom?.messages[key] ??
        builtin?.[key] ??
        MESSAGES["zh-CN"][key] ??
        key;
      if (vars) {
        for (const [k, v] of Object.entries(vars)) {
          text = text.replace(new RegExp(`\\{${k}\\}`, "g"), String(v));
        }
      }
      return text;
    },
    [locale, customLocales],
  );

  useEffect(() => {
    try {
      localStorage.setItem("kscroop.locale", locale);
    } catch {}
  }, [locale]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 2800);
  }, []);

  const pushLocalLog = useCallback((level: LogEvent["level"], message: string) => {
    const time = new Date().toTimeString().slice(0, 8);
    setLogs((prev) => [...prev.slice(-299), { time, level, message }]);
  }, []);

  const loadWorkspace = useCallback(async (isInitial = false) => {
    try {
      const data = await api.getWorkspace();
      setSnapshot(data);
      setScoopCfgDraft(data.scoopConfig);
      setRetentionDraft(data.retention);
      setSelectedUpdates(new Set(data.packages.filter((p) => p.hasUpdate && !p.held).map((p) => p.name)));
      setSelectedCleanup(new Set(data.cleanupItems.map((c) => c.id)));
      if (isInitial) {
        setInitOpts((prev) => ({
          ...prev,
          scoopDir: prev.scoopDir || data.scoopConfig.scoopRoot,
          proxy: prev.proxy || data.scoopConfig.proxy,
        }));
        setExpandedBuckets(new Set(data.buckets.map((b) => b.name)));
        if (!data.scoopConfig.installed) {
          setView("settings");
          setSettingsTab("init");
        } else {
          const firstUpdatable = data.packages.find((p) => p.hasUpdate);
          if (firstUpdatable) {
            setSelectedPkgId(firstUpdatable.id);
          } else if (data.packages.length > 0) {
            setSelectedPkgId(data.packages[0].id);
            setView("package");
          }
        }
        pushLocalLog(
          "info",
          `[init] 已载入 ${data.buckets.length} 个 Bucket，${data.packages.length} 个已安装软件（Scoop: ${data.proxy.scoopRoot}）`,
        );
      }
    } catch (err) {
      pushLocalLog("err", `[error] 加载 Scoop 状态失败: ${String(err)}`);
      showToast("加载 Scoop 数据失败，请展开日志查看");
    } finally {
      setLoading(false);
    }
  }, [pushLocalLog, showToast]);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", dark);
    try {
      localStorage.setItem("kscroop.theme", dark ? "dark" : "light");
    } catch {
      // ignore storage errors
    }
  }, [dark]);

  useEffect(() => {
    loadWorkspace(true);
    reloadCustomLocales(false);
    let unlistenLog: (() => void) | undefined;
    let unlistenProg: (() => void) | undefined;
    api.onLog((evt) => {
      setLogs((prev) => [...prev.slice(-299), evt]);
    }).then((fn) => {
      unlistenLog = fn;
    });
    api.onProgress((evt) => {
      setProgress(evt.active ? evt : null);
    }).then((fn) => {
      unlistenProg = fn;
    });
    return () => {
      unlistenLog?.();
      unlistenProg?.();
    };
  }, [loadWorkspace, reloadCustomLocales]);

  useEffect(() => {
    if (consoleOpen) {
      consoleEndRef.current?.scrollIntoView({ behavior: "smooth" });
    }
  }, [logs, consoleOpen]);

  useEffect(() => {
    if (!draggingPane) return;
    const onMove = (e: MouseEvent) => {
      if (draggingPane === "sidebar") {
        const next = Math.max(210, Math.min(480, e.clientX));
        setSidebarWidth(next);
      } else if (draggingPane === "console") {
        const next = Math.max(110, Math.min(460, window.innerHeight - e.clientY - 34));
        setConsoleHeight(next);
      }
    };
    const onUp = () => {
      setDraggingPane(null);
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
    };
    document.body.style.userSelect = "none";
    document.body.style.cursor = draggingPane === "sidebar" ? "col-resize" : "row-resize";
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
    };
  }, [draggingPane]);

  useEffect(() => {
    try {
      localStorage.setItem("kscroop.sidebarWidth", String(Math.round(sidebarWidth)));
    } catch {}
  }, [sidebarWidth]);

  useEffect(() => {
    try {
      localStorage.setItem("kscroop.consoleHeight", String(Math.round(consoleHeight)));
    } catch {}
  }, [consoleHeight]);

  useEffect(() => {
    try {
      localStorage.setItem("kscroop.catalogPageSize", String(catalogPageSize));
    } catch {}
  }, [catalogPageSize]);

  useEffect(() => {
    try {
      localStorage.setItem("kscroop.historyPageSize", String(historyPageSize));
    } catch {}
  }, [historyPageSize]);

  const openBucketExplorer = useCallback(async (bucketName: string) => {
    setView("bucket");
    setSelectedBucketId(bucketName);
    setBucketSearch("");
    setBucketTag("all");
    setBucketStatus("all");
    setCatalogPage(1);
    setCatalogLoading(true);
    try {
      const items = await api.browseBucket(bucketName);
      setCatalog(items);
    } catch (err) {
      pushLocalLog("err", `[bucket] 浏览 ${bucketName} 失败: ${String(err)}`);
      showToast(`无法读取 Bucket: ${bucketName}`);
      setCatalog([]);
    } finally {
      setCatalogLoading(false);
    }
  }, [pushLocalLog, showToast]);

  const runAction = useCallback(
    async (label: string, fn: () => Promise<{ success: boolean; message: string }>, reloadBucket?: string) => {
      setBusyMsg(label);
      setConsoleOpen(true);
      try {
        const res = await fn();
        showToast(res.success ? `${label}：${res.message}` : `失败：${res.message}`);
        await loadWorkspace(false);
        if (reloadBucket) {
          const items = await api.browseBucket(reloadBucket);
          setCatalog(items);
        }
      } catch (err) {
        pushLocalLog("err", `[error] ${label} 异常: ${String(err)}`);
        showToast(`${label} 出错`);
      } finally {
        setBusyMsg(null);
      }
    },
    [loadWorkspace, pushLocalLog, showToast],
  );

  const handleRefreshBuckets = () =>
    runAction("刷新全部 Bucket", () => api.refreshBuckets(), view === "bucket" && selectedBucketId ? selectedBucketId : undefined);

  const handleProbeProxy = async () => {
    try {
      const p = await api.probeProxy();
      setSnapshot((prev) => (prev ? { ...prev, proxy: p } : prev));
      if (p.configured) {
        const msg = p.reachable
          ? `代理 ${p.configured} 正常连通 (${p.latencyMs ?? 0}ms)`
          : `代理 ${p.configured} 当前不可达`;
        pushLocalLog(p.reachable ? "ok" : "warn", `[proxy] ${msg}`);
        showToast(msg);
      } else {
        showToast("Scoop 未配置独立 proxy（将沿用系统/Git 配置）");
      }
    } catch (e) {
      showToast(`探测失败: ${String(e)}`);
    }
  };

  const openEditBucket = useCallback((b: BucketInfo) => {
    setEditBucketTarget(b);
    setEditBucketName(b.name);
    setEditBucketUrl(b.remoteUrl);
    setEditBucketBranch(b.branch);
  }, []);

  const handleSaveEditBucket = async () => {
    if (!editBucketTarget) return;
    const oldName = editBucketTarget.name;
    const nextName = editBucketName.trim();
    const nextUrl = editBucketUrl.trim();
    const nextBranch = editBucketBranch.trim();
    if (!nextName || !nextUrl) {
      showToast(`${t("modal.bucketName")} / ${t("modal.bucketUrl")}`);
      return;
    }
    setEditBucketTarget(null);
    await runAction(`${t("bucket.edit")} ${oldName}`, () =>
      api.updateBucket(oldName, nextName, nextUrl, nextBranch),
    );
    if (selectedBucketId === oldName) {
      setSelectedBucketId(nextName);
    }
    if (expandedBuckets.has(oldName) && nextName !== oldName) {
      setExpandedBuckets((prev) => {
        const s = new Set(prev);
        s.delete(oldName);
        s.add(nextName);
        return s;
      });
    }
    if (view === "bucket" && (selectedBucketId === oldName || selectedBucketId === nextName)) {
      openBucketExplorer(nextName);
    }
  };

  const handleConfirmDeleteBucket = async () => {
    if (!deleteBucketTarget) return;
    const targetName = deleteBucketTarget.name;
    setDeleteBucketTarget(null);
    await runAction(`${t("bucket.remove")} (${targetName})`, () => api.removeBucket(targetName));
    if (selectedBucketId === targetName) {
      setSelectedBucketId(null);
      setView("updates");
    }
  };

  const handleAddBucket = async () => {
    const name = newBucketName.trim();
    const url = newBucketUrl.trim();
    if (!name || !url) {
      showToast("请填写 Bucket 名称和 Git 仓库地址");
      return;
    }
    setAddModalOpen(false);
    await runAction(`添加 Bucket (${name})`, () => api.addBucket(name, url));
    setNewBucketName("");
    setNewBucketUrl("");
    setExpandedBuckets((prev) => new Set(prev).add(name));
    openBucketExplorer(name);
  };

  const packages = snapshot?.packages ?? [];
  const buckets = snapshot?.buckets ?? [];
  const updatablePackages = useMemo(() => packages.filter((p) => p.hasUpdate), [packages]);
  const totalCleanupBytes = useMemo(
    () => (snapshot?.cleanupItems ?? []).reduce((acc, i) => acc + i.sizeBytes, 0),
    [snapshot],
  );

  const selectedPkg: InstalledPackage | undefined = useMemo(
    () => packages.find((p) => p.id === selectedPkgId) ?? packages[0],
    [packages, selectedPkgId],
  );

  const selectedBucket: BucketInfo | undefined = useMemo(
    () => buckets.find((b) => b.name === selectedBucketId) ?? buckets[0],
    [buckets, selectedBucketId],
  );

  // Filtered bucket catalog
  const bucketTags = useMemo(() => {
    const set = new Set<string>(["all"]);
    catalog.forEach((c) => c.tags.forEach((tg) => set.add(tg)));
    return Array.from(set);
  }, [catalog]);

  const filteredCatalog = useMemo(() => {
    const q = bucketSearch.trim().toLowerCase();
    return catalog.filter((item) => {
      if (bucketStatus === "installed" && !item.installed) return false;
      if (bucketStatus === "available" && item.installed) return false;
      if (bucketStatus === "update" && !item.hasUpdate) return false;
      if (bucketTag !== "all" && !item.tags.includes(bucketTag)) return false;
      if (q) {
        const tagLabels = item.tags.map((tg) => `${tg} ${t(`tag.${tg}`)}`).join(" ");
        const hay = `${item.name} ${item.description} ${item.license} ${tagLabels}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [catalog, bucketSearch, bucketStatus, bucketTag, t]);

  const filteredHistory = useMemo(() => {
    const q = historySearch.trim().toLowerCase();
    const list = snapshot?.history ?? [];
    if (!q) return list;
    return list.filter((h) =>
      `${h.name} ${h.bucket} ${h.version} ${h.action} ${h.message}`.toLowerCase().includes(q),
    );
  }, [snapshot, historySearch]);

  const toggleExpandBucket = (name: string) => {
    setExpandedBuckets((prev) => {
      const next = new Set(prev);
      if (next.has(name)) next.delete(name);
      else next.add(name);
      return next;
    });
  };

  const proxy = snapshot?.proxy;

  return (
    <div className="h-screen flex flex-col overflow-hidden" style={{ background: "var(--bg)", color: "var(--text)" }}>
      {/* Top Command Bar */}
      <header
        className="h-12 shrink-0 flex items-center justify-between gap-3 px-4 border-b"
        style={{ background: "var(--sidebar)", borderColor: "var(--border)" }}
      >
        <div className="flex items-center gap-3 min-w-0">
          <div className="flex items-center gap-2 shrink-0">
            <span
              className="w-7 h-7 rounded-lg flex items-center justify-center shadow-sm"
              style={{ background: "var(--accent)", color: "var(--accent-fg)" }}
            >
              <GitBranch className="w-4 h-4" />
            </span>
            <div className="leading-tight">
              <div className="text-sm font-semibold tracking-tight">kscroop</div>
              <div className="text-[11px]" style={{ color: "var(--text-faint)" }}>
                {t("app.subtitle")}
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={handleProbeProxy}
            className="hidden md:inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-xs transition-colors cursor-pointer"
            style={{ background: "var(--surface)", borderColor: "var(--border)" }}
            title="点击重新探测代理连通性"
          >
            {proxy?.configured ? (
              proxy.reachable ? (
                <>
                  <Wifi className="w-3.5 h-3.5" style={{ color: "var(--ok)" }} />
                  <span className="font-medium tabular-nums">{proxy.configured}</span>
                  <span style={{ color: "var(--text-muted)" }}>
                    {proxy.latencyMs != null ? `${proxy.latencyMs}ms` : t("top.proxyReady")}
                  </span>
                </>
              ) : (
                <>
                  <WifiOff className="w-3.5 h-3.5" style={{ color: "var(--err)" }} />
                  <span className="tabular-nums">{proxy.configured}</span>
                  <span style={{ color: "var(--err)" }}>{t("top.proxyOffline")}</span>
                </>
              )
            ) : (
              <>
                <Wifi className="w-3.5 h-3.5" style={{ color: "var(--text-muted)" }} />
                <span style={{ color: "var(--text-muted)" }}>{t("top.proxyDirect")}</span>
              </>
            )}
          </button>
        </div>

        {/* Global Search */}
        <div className="relative flex-1 max-w-md">
          <Search
            className="w-3.5 h-3.5 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none"
            style={{ color: "var(--text-muted)" }}
          />
          <input
            type="search"
            value={treeSearch}
            onChange={(e) => setTreeSearch(e.target.value)}
            placeholder={t("top.searchPlaceholder")}
            className="w-full h-8 pl-8 pr-3 rounded-md border text-xs outline-none transition-colors"
            style={{
              background: "var(--surface)",
              borderColor: "var(--border)",
              color: "var(--text)",
            }}
          />
        </div>

        {/* Right Actions */}
        <div className="flex items-center gap-2 shrink-0">
          {busyMsg && (
            <span className="hidden lg:inline-flex items-center gap-1.5 text-xs px-2 py-1 rounded" style={{ color: "var(--accent)", background: "var(--accent-soft)" }}>
              <RefreshCw className="w-3 h-3 animate-spin" />
              {busyMsg}
            </span>
          )}

          <div
            className="hidden sm:inline-flex items-center gap-1 h-8 px-2 rounded-md border text-xs"
            style={{ background: "var(--surface)", borderColor: "var(--border)", color: "var(--text-muted)" }}
            title="切换语言 / Language"
          >
            <Globe className="w-3.5 h-3.5 shrink-0" />
            <select
              value={locale}
              onChange={(e) => setLocale(e.target.value)}
              className="bg-transparent outline-none text-xs cursor-pointer"
              style={{ color: "var(--text)" }}
            >
              {BUILTIN_LOCALES.map((l) => (
                <option key={l.code} value={l.code} style={{ background: "var(--surface)", color: "var(--text)" }}>
                  {l.name}
                </option>
              ))}
              {customLocales
                .filter((c) => !BUILTIN_LOCALES.some((b) => b.code === c.code))
                .map((c) => (
                  <option key={c.code} value={c.code} style={{ background: "var(--surface)", color: "var(--text)" }}>
                    {c.name} ({c.code})
                  </option>
                ))}
            </select>
          </div>

          <button
            type="button"
            onClick={() => setView("settings")}
            className="w-8 h-8 rounded-md border flex items-center justify-center transition-colors cursor-pointer"
            style={
              view === "settings"
                ? { background: "var(--accent-soft)", borderColor: "var(--accent)", color: "var(--accent)" }
                : { background: "var(--surface)", borderColor: "var(--border)", color: "var(--text-muted)" }
            }
            title="Scoop 初始化与版本保留设置"
          >
            <Settings className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => setDark((d) => !d)}
            className="w-8 h-8 rounded-md border flex items-center justify-center transition-colors cursor-pointer"
            style={{ background: "var(--surface)", borderColor: "var(--border)", color: "var(--text-muted)" }}
            title="切换明暗主题"
          >
            {dark ? <Sun className="w-3.5 h-3.5" /> : <Moon className="w-3.5 h-3.5" />}
          </button>

          <button
            type="button"
            disabled={!!busyMsg}
            onClick={handleRefreshBuckets}
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border text-xs font-medium transition-colors cursor-pointer disabled:opacity-50"
            style={{ background: "var(--surface)", borderColor: "var(--border)" }}
          >
            <RefreshCw className={`w-3.5 h-3.5 ${busyMsg?.includes("刷新") ? "animate-spin" : ""}`} />
            <span>{t("top.refreshBuckets")}</span>
          </button>

          <button
            type="button"
            disabled={!!busyMsg || updatablePackages.length === 0}
            onClick={() =>
              runAction(
                `批量更新 (${updatablePackages.filter((p) => !p.held).length} 个)`,
                () => api.updatePackagesBatch(updatablePackages.filter((p) => !p.held).map((p) => p.name)),
              )
            }
            className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md text-xs font-medium transition-opacity cursor-pointer disabled:opacity-45"
            style={{ background: "var(--accent)", color: "var(--accent-fg)" }}
          >
            <span>{t("top.updateAll")}</span>
            <span className="px-1.5 py-0.5 rounded bg-black/15 tabular-nums leading-none">
              {updatablePackages.length}
            </span>
          </button>
        </div>
      </header>

      {/* Main Split Workbench */}
      <div className="flex-1 flex min-h-0">
        {/* Left Tree Sidebar */}
        <aside
          className="shrink-0 flex flex-col"
          style={{ width: `${sidebarWidth}px`, background: "var(--sidebar)" }}
        >
          {/* Root Views */}
          <div className="p-2.5 border-b space-y-0.5" style={{ borderColor: "var(--border)" }}>
            <SidebarRootBtn
              active={view === "updates"}
              onClick={() => setView("updates")}
              icon={<ArrowUpCircle className="w-3.5 h-3.5" style={{ color: "var(--warn)" }} />}
              label={t("nav.updates")}
              badge={
                <span
                  className="px-1.5 py-0.5 rounded-full text-[11px] font-medium tabular-nums"
                  style={{
                    background: updatablePackages.length > 0 ? "var(--warn-soft)" : "var(--surface)",
                    color: updatablePackages.length > 0 ? "var(--warn)" : "var(--text-muted)",
                  }}
                >
                  {updatablePackages.length}
                </span>
              }
            />
            <SidebarRootBtn
              active={view === "history"}
              onClick={() => setView("history")}
              icon={<History className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} />}
              label={t("nav.history")}
              badge={
                <span className="text-[11px] tabular-nums" style={{ color: "var(--text-muted)" }}>
                  {snapshot?.history.length ?? 0}
                </span>
              }
            />
            <SidebarRootBtn
              active={view === "cleanup"}
              onClick={() => setView("cleanup")}
              icon={<Trash2 className="w-3.5 h-3.5" style={{ color: "var(--text-muted)" }} />}
              label={t("nav.cleanup")}
              badge={
                <span className="text-[11px] tabular-nums" style={{ color: "var(--text-muted)" }}>
                  {formatBytes(totalCleanupBytes)}
                </span>
              }
            />
            <SidebarRootBtn
              active={view === "settings"}
              onClick={() => setView("settings")}
              icon={<Settings className="w-3.5 h-3.5" style={{ color: "var(--text-muted)" }} />}
              label={t("nav.settings")}
              badge={
                <span className="text-[11px] tabular-nums" style={{ color: "var(--text-faint)" }}>
                  {t("nav.keepBadge", { n: snapshot?.retention.defaultKeepVersions ?? 2 })}
                </span>
              }
            />
          </div>

          {/* Tree Header & Add Bucket */}
          <div className="px-3 pt-2.5 pb-1.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-medium" style={{ color: "var(--text-muted)" }}>
                {t("nav.bucketTree")}
              </span>
              <button
                type="button"
                onClick={() => setAddModalOpen(true)}
                className="inline-flex items-center gap-1 px-2 py-0.5 rounded border text-[11px] transition-colors cursor-pointer"
                style={{ background: "var(--surface)", borderColor: "var(--border)", color: "var(--text)" }}
              >
                <Plus className="w-3 h-3" />
                <span>{t("nav.add")}</span>
              </button>
            </div>
            <div className="flex items-center gap-1">
              {(
                [
                  ["all", t("nav.filterAll")],
                  ["update", t("nav.filterUpdate")],
                  ["held", t("nav.filterHeld")],
                ] as const
              ).map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setTreeFilter(k)}
                  className="px-2 py-0.5 rounded text-[11px] transition-colors cursor-pointer"
                  style={
                    treeFilter === k
                      ? { background: "var(--accent)", color: "var(--accent-fg)", fontWeight: 600 }
                      : { color: "var(--text-muted)" }
                  }
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          {/* Tree List */}
          <nav className="flex-1 overflow-y-auto thin-scroll px-2 pb-4 space-y-1">
            {loading ? (
              <div className="px-3 py-6 text-xs" style={{ color: "var(--text-muted)" }}>
                {t("nav.scanning")}
              </div>
            ) : (
              buckets.map((b) => {
                const q = treeSearch.trim().toLowerCase();
                const pkgs = packages.filter((p) => {
                  if (p.bucket !== b.name) return false;
                  if (treeFilter === "update" && !p.hasUpdate) return false;
                  if (treeFilter === "held" && !p.held) return false;
                  if (q && !`${p.name} ${p.description} ${b.name}`.toLowerCase().includes(q)) return false;
                  return true;
                });
                if (pkgs.length === 0 && (q || treeFilter !== "all")) return null;
                const expanded = expandedBuckets.has(b.name) || q.length > 0;
                const isBucketActive = view === "bucket" && selectedBucketId === b.name;

                return (
                  <div key={b.id}>
                    <div
                      className="group flex items-center gap-0.5 rounded-md transition-colors"
                      style={isBucketActive ? { background: "var(--accent-soft)" } : undefined}
                    >
                      <button
                        type="button"
                        onClick={() => toggleExpandBucket(b.name)}
                        className="p-1.5 cursor-pointer"
                        style={{ color: "var(--text-muted)" }}
                        aria-label={`展开或折叠 ${b.name}`}
                      >
                        {expanded ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                      </button>

                      <button
                        type="button"
                        onClick={() => openBucketExplorer(b.name)}
                        className="flex-1 flex items-center justify-between gap-2 py-1.5 pr-1.5 text-xs font-medium text-left min-w-0 cursor-pointer"
                        style={{ color: isBucketActive ? "var(--accent)" : "var(--text)" }}
                        title={`${b.name} (${b.installedCount} / ${b.manifestCount})`}
                      >
                        <span className="flex items-center gap-1.5 min-w-0">
                          <FolderGit2 className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--accent)" }} />
                          <span className="truncate">{b.name}</span>
                        </span>
                        <span className="flex items-center gap-1.5 shrink-0">
                          {b.updateCount > 0 && (
                            <span
                              className="px-1.5 py-0.5 rounded text-[11px] tabular-nums leading-none"
                              style={{ background: "var(--warn-soft)", color: "var(--warn)" }}
                            >
                              {b.updateCount}
                            </span>
                          )}
                          <span
                            className="inline-flex items-center px-2 py-0.5 rounded-full border text-[11px] tabular-nums leading-none"
                            style={{
                              background: "var(--surface)",
                              borderColor: "var(--border)",
                              color: "var(--text-muted)",
                            }}
                          >
                            {b.installedCount} / {b.manifestCount}
                          </span>
                        </span>
                      </button>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          openEditBucket(b);
                        }}
                        className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 mr-1 rounded transition-opacity cursor-pointer"
                        style={{ color: "var(--text-muted)" }}
                        title={t("bucket.edit")}
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                    </div>

                    {expanded && (
                      <div className="tree-children mt-0.5 mb-1.5 space-y-0.5">
                        {pkgs.map((p) => {
                          const active = view === "package" && selectedPkg?.id === p.id;
                          const dotColor = p.held
                            ? "var(--lock)"
                            : p.hasUpdate
                              ? "var(--warn)"
                              : "var(--ok)";
                          return (
                            <button
                              key={p.id}
                              type="button"
                              onClick={() => {
                                setSelectedPkgId(p.id);
                                setView("package");
                              }}
                              className="tree-leaf w-full flex items-center justify-between gap-2 px-2 py-1.5 rounded-md text-xs text-left transition-colors cursor-pointer"
                              style={
                                active
                                  ? { background: "var(--accent-soft)", color: "var(--accent)", fontWeight: 600 }
                                  : { color: "var(--text)" }
                              }
                            >
                              <span className="flex items-center gap-2 min-w-0">
                                <span
                                  className="w-1.5 h-1.5 rounded-full shrink-0"
                                  style={{ background: dotColor }}
                                />
                                <span className="truncate">{p.name}</span>
                              </span>
                              <span
                                className="shrink-0 inline-flex items-center gap-1 text-[11px] tabular-nums"
                                style={{
                                  color: p.held
                                    ? "var(--lock)"
                                    : p.hasUpdate
                                      ? "var(--warn)"
                                      : "var(--text-faint)",
                                }}
                                title={p.held ? "已锁定版本 (Hold)" : undefined}
                              >
                                {p.held && (
                                  <span
                                    className="inline-flex items-center justify-center w-4 h-4 rounded-full"
                                    style={{ background: "var(--lock-soft)", color: "var(--lock)" }}
                                  >
                                    <Lock className="w-2.5 h-2.5 shrink-0" />
                                  </span>
                                )}
                                <span>{p.hasUpdate ? p.latest : p.current}</span>
                              </span>
                            </button>
                          );
                        })}

                        <button
                          type="button"
                          onClick={() => openBucketExplorer(b.name)}
                          className="tree-leaf w-full flex items-center gap-1.5 px-2 py-1 rounded-md text-[11px] transition-colors cursor-pointer"
                          style={{ color: "var(--accent)" }}
                        >
                          <Search className="w-3 h-3 shrink-0" />
                          <span>{t("nav.browseAll")} ({b.manifestCount})</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </nav>

          {/* Sidebar Footer */}
          <div
            className="px-3 py-2 border-t flex items-center justify-between text-[11px]"
            style={{ borderColor: "var(--border)", color: "var(--text-faint)" }}
          >
            <span className="truncate">
              {t("nav.installedSummary", { apps: packages.length, buckets: buckets.length })}
            </span>
            <button
              type="button"
              onClick={() => {
                if (expandedBuckets.size > 0) setExpandedBuckets(new Set());
                else setExpandedBuckets(new Set(buckets.map((b) => b.name)));
              }}
              className="shrink-0 cursor-pointer hover:underline"
              style={{ color: "var(--accent)" }}
            >
              {expandedBuckets.size > 0 ? t("nav.collapseAll") : t("nav.expandAll")}
            </button>
          </div>
        </aside>

        {/* Vertical Resizer */}
        <div
          className={`resizer-v ${draggingPane === "sidebar" ? "dragging" : ""}`}
          onMouseDown={() => setDraggingPane("sidebar")}
          title="左右拖拽调整侧边栏宽度"
        />

        {/* Right Detail Workspace + Console */}
        <main className="flex-1 min-w-0 flex flex-col">
          <div className="flex-1 overflow-y-auto thin-scroll p-6">
            {/* UPDATES VIEW */}
            {view === "updates" && (
              <div className="max-w-4xl space-y-5">
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <h1 className="text-lg font-semibold tracking-tight">{t("updates.title")}</h1>
                    <p className="text-xs mt-0.5" style={{ color: "var(--text-muted)" }}>
                      {t("updates.desc")}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={!!busyMsg || selectedUpdates.size === 0}
                    onClick={() =>
                      runAction(t("updates.updateSelected", { n: selectedUpdates.size }), () =>
                        api.updatePackagesBatch(Array.from(selectedUpdates)),
                      )
                    }
                    className="h-8 px-3.5 rounded-md text-xs font-medium cursor-pointer disabled:opacity-45"
                    style={{ background: "var(--accent)", color: "var(--accent-fg)" }}
                  >
                    {t("updates.updateSelected", { n: selectedUpdates.size })}
                  </button>
                </div>

                {updatablePackages.length === 0 ? (
                  <div
                    className="rounded-lg border p-10 text-center space-y-1.5"
                    style={{ background: "var(--surface)", borderColor: "var(--border)" }}
                  >
                    <div className="text-sm font-medium" style={{ color: "var(--ok)" }}>
                      {t("updates.allUpToDate")}
                    </div>
                    <p className="text-xs" style={{ color: "var(--text-muted)" }}>
                      {t("updates.allUpToDateHint")}
                    </p>
                  </div>
                ) : (
                  <div
                    className="rounded-lg border overflow-x-auto"
                    style={{ background: "var(--surface)", borderColor: "var(--border)" }}
                  >
                    <table className="w-full text-xs">
                      <thead className="border-b" style={{ borderColor: "var(--border)", color: "var(--text-muted)" }}>
                        <tr>
                          <th className="w-10 py-2.5 pl-3 text-left">
                            <input
                              type="checkbox"
                              checked={selectedUpdates.size === updatablePackages.length && updatablePackages.length > 0}
                              onChange={(e) => {
                                if (e.target.checked)
                                  setSelectedUpdates(new Set(updatablePackages.map((p) => p.name)));
                                else setSelectedUpdates(new Set());
                              }}
                            />
                          </th>
                          <th className="py-2.5 text-left font-medium">{t("updates.colApp")}</th>
                          <th className="py-2.5 text-left font-medium">{t("updates.colBucket")}</th>
                          <th className="py-2.5 text-left font-medium">{t("updates.colDiff")}</th>
                          <th className="py-2.5 text-right font-medium">{t("updates.colSize")}</th>
                          <th className="py-2.5 pr-3 text-right font-medium">{t("updates.colAction")}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y" style={{ borderColor: "var(--border)" }}>
                        {updatablePackages.map((p) => (
                          <tr key={p.id}>
                            <td className="py-2.5 pl-3">
                              <input
                                type="checkbox"
                                checked={selectedUpdates.has(p.name)}
                                onChange={(e) => {
                                  const next = new Set(selectedUpdates);
                                  if (e.target.checked) next.add(p.name);
                                  else next.delete(p.name);
                                  setSelectedUpdates(next);
                                }}
                              />
                            </td>
                            <td className="py-2.5">
                              <button
                                type="button"
                                onClick={() => {
                                  setSelectedPkgId(p.id);
                                  setView("package");
                                }}
                                className="font-medium hover:underline cursor-pointer text-left"
                              >
                                {p.name}
                              </button>
                              {p.held && (
                                <span
                                  className="ml-1.5 px-1.5 py-0.5 rounded text-[10px]"
                                  style={{ background: "var(--bg)", color: "var(--text-muted)" }}
                                >
                                  Hold
                                </span>
                              )}
                            </td>
                            <td className="py-2.5" style={{ color: "var(--text-muted)" }}>
                              {p.bucket}
                            </td>
                            <td className="py-2.5 tabular-nums">
                              <span style={{ color: "var(--text-muted)" }}>{p.current}</span>
                              <span className="mx-1.5" style={{ color: "var(--text-faint)" }}>
                                →
                              </span>
                              <span className="font-medium" style={{ color: "var(--warn)" }}>
                                {p.latest}
                              </span>
                            </td>
                            <td className="py-2.5 text-right tabular-nums" style={{ color: "var(--text-muted)" }}>
                              {formatBytes(p.sizeBytes)}
                            </td>
                            <td className="py-2.5 pr-3 text-right">
                              <button
                                type="button"
                                disabled={!!busyMsg}
                                onClick={() =>
                                  runAction(`更新 ${p.name}`, () => api.updatePackage(p.bucket, p.name, p.latest))
                                }
                                className="px-2.5 py-1 rounded border cursor-pointer disabled:opacity-45"
                                style={{ background: "var(--bg)", borderColor: "var(--border)" }}
                              >
                                {t("updates.btnUpdate")}
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </div>
            )}

            {/* PACKAGE DETAIL VIEW */}
            {view === "package" && selectedPkg && (
              <div className="max-w-4xl space-y-5">
                <div className="flex items-center gap-1.5 text-xs" style={{ color: "var(--text-faint)" }}>
                  <span>scoop</span>
                  <span>/</span>
                  <button
                    type="button"
                    onClick={() => openBucketExplorer(selectedPkg.bucket)}
                    className="hover:underline cursor-pointer"
                    style={{ color: "var(--text-muted)" }}
                  >
                    {selectedPkg.bucket}
                  </button>
                  <span>/</span>
                  <span style={{ color: "var(--text)" }} className="font-medium">
                    {selectedPkg.name}
                  </span>
                </div>

                {/* Header */}
                <div
                  className="flex flex-wrap items-start justify-between gap-4 pb-4 border-b"
                  style={{ borderColor: "var(--border)" }}
                >
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2.5">
                      <h1 className="text-xl font-semibold tracking-tight">{selectedPkg.name}</h1>
                      {selectedPkg.hasUpdate ? (
                        <span
                          className="px-2 py-0.5 rounded-full text-xs font-medium"
                          style={{ background: "var(--warn-soft)", color: "var(--warn)" }}
                        >
                          {t("pkg.updatable", { v: selectedPkg.latest })}
                        </span>
                      ) : selectedPkg.held ? (
                        <span
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-medium"
                          style={{ background: "var(--lock-soft)", color: "var(--lock)" }}
                        >
                          <Lock className="w-3 h-3" />
                          <span>{t("pkg.held")}</span>
                        </span>
                      ) : (
                        <span
                          className="px-2 py-0.5 rounded-full text-xs font-medium"
                          style={{ background: "var(--ok-soft)", color: "var(--ok)" }}
                        >
                          {t("pkg.latest")}
                        </span>
                      )}
                    </div>
                    <p className="text-xs max-w-2xl leading-relaxed" style={{ color: "var(--text-muted)" }}>
                      {selectedPkg.description}
                    </p>
                    <div
                      className="flex flex-wrap items-center gap-4 pt-1 text-xs tabular-nums"
                      style={{ color: "var(--text-muted)" }}
                    >
                      <span>
                        {t("pkg.current")} <strong style={{ color: "var(--text)" }}>v{selectedPkg.current}</strong>
                      </span>
                      <span>
                        {t("pkg.localVersions")}{" "}
                        <strong style={{ color: "var(--text)" }}>
                          {selectedPkg.versions.filter((v) => v.status !== "available").length}
                        </strong>
                      </span>
                      <span>
                        {t("pkg.size")} <strong style={{ color: "var(--text)" }}>{formatBytes(selectedPkg.sizeBytes)}</strong>
                      </span>
                      <span>{t("pkg.license")} {selectedPkg.license}</span>
                    </div>

                    {/* Multi-bucket non-destructive switch strip */}
                    {selectedPkg.availableBuckets.length > 1 && (
                      <div className="flex flex-wrap items-center gap-1.5 pt-2 text-xs">
                        <span
                          className="inline-flex items-center gap-1 mr-1"
                          style={{ color: "var(--text-muted)" }}
                        >
                          <ArrowLeftRight className="w-3.5 h-3.5" />
                          <span>{t("pkg.switchBucket")}</span>
                        </span>
                        {selectedPkg.availableBuckets.map((ab) => {
                          const isCurrentBucket = ab.bucket === selectedPkg.bucket;
                          return (
                            <button
                              key={ab.bucket}
                              type="button"
                              disabled={!!busyMsg || isCurrentBucket}
                              onClick={async () => {
                                await runAction(
                                  `${selectedPkg.name} -> ${ab.bucket}`,
                                  () => api.switchPackageBucket(selectedPkg.name, selectedPkg.bucket, ab.bucket),
                                );
                                setSelectedPkgId(`${ab.bucket}/${selectedPkg.name}`);
                                setExpandedBuckets((prev) => new Set(prev).add(ab.bucket));
                              }}
                              className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full border text-[11px] tabular-nums transition-colors cursor-pointer disabled:cursor-default"
                              style={
                                isCurrentBucket
                                  ? {
                                      background: "var(--accent-soft)",
                                      borderColor: "var(--accent)",
                                      color: "var(--accent)",
                                      fontWeight: 600,
                                    }
                                  : {
                                      background: "var(--surface)",
                                      borderColor: "var(--border)",
                                      color: "var(--text-muted)",
                                    }
                              }
                            >
                              <span>{ab.bucket}</span>
                              <span style={{ opacity: 0.8 }}>v{ab.version}</span>
                              {isCurrentBucket && <span>{t("pkg.currentBucketTag")}</span>}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {selectedPkg.hasUpdate && (
                      <button
                        type="button"
                        disabled={!!busyMsg}
                        onClick={() =>
                          runAction(`${t("updates.btnUpdate")} ${selectedPkg.name}`, () =>
                            api.updatePackage(selectedPkg.bucket, selectedPkg.name, selectedPkg.latest),
                          )
                        }
                        className="h-8 px-3.5 rounded-md text-xs font-medium cursor-pointer disabled:opacity-45"
                        style={{ background: "var(--accent)", color: "var(--accent-fg)" }}
                      >
                        {t("pkg.updateTo", { v: selectedPkg.latest })}
                      </button>
                    )}

                    <button
                      type="button"
                      disabled={!!busyMsg}
                      onClick={() =>
                        runAction(`${selectedPkg.held ? t("pkg.unhold") : t("pkg.hold")} ${selectedPkg.name}`, () =>
                          api.toggleHoldPackage(selectedPkg.name, !selectedPkg.held),
                        )
                      }
                      className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border text-xs font-medium cursor-pointer disabled:opacity-45"
                      style={{ background: "var(--surface)", borderColor: "var(--border)" }}
                    >
                      {selectedPkg.held ? <Unlock className="w-3.5 h-3.5" /> : <Lock className="w-3.5 h-3.5" />}
                      <span>{selectedPkg.held ? t("pkg.unhold") : t("pkg.hold")}</span>
                    </button>

                    <button
                      type="button"
                      disabled={!!busyMsg}
                      onClick={() =>
                        runAction(`${t("pkg.uninstall")} ${selectedPkg.name}`, () =>
                          api.uninstallPackage(selectedPkg.bucket, selectedPkg.name, selectedPkg.current),
                        )
                      }
                      className="h-8 px-3 rounded-md border text-xs cursor-pointer disabled:opacity-45"
                      style={{ background: "var(--surface)", borderColor: "var(--border)", color: "var(--err)" }}
                    >
                      {t("pkg.uninstall")}
                    </button>
                  </div>
                </div>

                {/* Sub Tabs */}
                <div className="flex items-center gap-1 border-b" style={{ borderColor: "var(--border)" }}>
                  {(
                    [
                      ["versions", t("pkg.tabVersions", { n: selectedPkg.versions.length })],
                      [
                        "history",
                        t("pkg.tabHistory", {
                          n: (snapshot?.history ?? []).filter((h) => h.pkgId === selectedPkg.id || h.name === selectedPkg.name).length,
                        }),
                      ],
                      ["info", t("pkg.tabInfo")],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setDetailTab(key)}
                      className="px-3 py-2 text-xs font-medium border-b-2 transition-colors cursor-pointer"
                      style={
                        detailTab === key
                          ? { borderColor: "var(--accent)", color: "var(--accent)" }
                          : { borderColor: "transparent", color: "var(--text-muted)" }
                      }
                    >
                      {label}
                    </button>
                  ))}
                </div>

                {/* Versions Timeline */}
                {detailTab === "versions" && (() => {
                  const ret = snapshot?.retention;
                  const pkgKey = selectedPkg.name.toLowerCase();
                  const overrideVal = ret?.perPackageKeep?.[pkgKey];
                  const hasOverride = overrideVal !== undefined;
                  const effectiveKeep = hasOverride ? overrideVal : (ret?.defaultKeepVersions ?? 2);
                  const unpinnedOldCount = selectedPkg.versions.filter((v) => v.status === "installed" && !v.pinned).length;
                  const excessCount = Math.max(0, unpinnedOldCount - effectiveKeep);

                  return (
                  <div className="space-y-3">
                    {/* Per-package retention policy bar */}
                    <div
                      className="rounded-lg border px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs"
                      style={{ background: "var(--surface)", borderColor: "var(--border)" }}
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <span style={{ color: "var(--text-muted)" }}>{t("pkg.keepLabel")}</span>
                        <input
                          type="number"
                          min={0}
                          max={50}
                          value={effectiveKeep}
                          onChange={async (e) => {
                            const val = Math.max(0, Math.min(50, Number(e.target.value) || 0));
                            const updated = await api.setPackageKeepVersions(selectedPkg.name, val);
                            setSnapshot((prev) => (prev ? { ...prev, retention: updated } : prev));
                            setRetentionDraft(updated);
                            showToast(`${selectedPkg.name}: ${t("retention.keepN", { n: val })}`);
                          }}
                          className="w-16 h-7 px-2 rounded border text-xs tabular-nums outline-none"
                          style={{ background: "var(--bg)", borderColor: "var(--border)", color: "var(--text)" }}
                        />
                        <span className="text-[11px]" style={{ color: hasOverride ? "var(--accent)" : "var(--text-faint)" }}>
                          {hasOverride
                            ? t("pkg.keepOverride")
                            : t("pkg.keepFollow", { n: ret?.defaultKeepVersions ?? 2 })}
                        </span>
                        {hasOverride && (
                          <button
                            type="button"
                            onClick={async () => {
                              const updated = await api.setPackageKeepVersions(selectedPkg.name, null);
                              setSnapshot((prev) => (prev ? { ...prev, retention: updated } : prev));
                              setRetentionDraft(updated);
                              showToast(`${selectedPkg.name}: ${t("pkg.keepReset")}`);
                            }}
                            className="text-[11px] hover:underline cursor-pointer"
                            style={{ color: "var(--text-muted)" }}
                          >
                            {t("pkg.keepReset")}
                          </button>
                        )}
                      </div>

                      <button
                        type="button"
                        disabled={!!busyMsg || excessCount === 0}
                        onClick={() =>
                          runAction(`${selectedPkg.name}`, () =>
                            api.applyRetentionCleanup(selectedPkg.name),
                          )
                        }
                        className="inline-flex items-center gap-1.5 h-7 px-2.5 rounded border text-xs cursor-pointer disabled:opacity-45"
                        style={{ background: "var(--bg)", borderColor: "var(--border)" }}
                      >
                        <Sparkles className="w-3 h-3" style={{ color: "var(--accent)" }} />
                        <span>{excessCount > 0 ? t("pkg.pruneExcess", { n: excessCount }) : t("pkg.pruneOk")}</span>
                      </button>
                    </div>

                    <div className="flex items-center justify-between text-xs" style={{ color: "var(--text-muted)" }}>
                      <span>{t("pkg.timelineHint")}</span>
                      <span className="tabular-nums">{t("pkg.nodeCount", { n: selectedPkg.versions.length })}</span>
                    </div>
                    <div className="relative pl-5 space-y-3">
                      <span
                        className="absolute left-[7px] top-3 bottom-3 w-px"
                        style={{ background: "var(--border)" }}
                      />
                      {selectedPkg.versions.map((v) => {
                        const dotBg =
                          v.status === "available"
                            ? "var(--warn)"
                            : v.status === "current"
                              ? "var(--ok)"
                              : v.pinned
                                ? "var(--lock)"
                                : "var(--text-faint)";
                        const noteText =
                          v.status === "available"
                            ? t("pkg.noteAvailable")
                            : v.status === "current"
                              ? selectedPkg.held
                                ? t("pkg.noteCurrentHeld")
                                : t("pkg.noteCurrent")
                              : v.pinned
                                ? t("pkg.notePinned")
                                : t("pkg.noteLocal");
                        const sourceText =
                          v.status === "available"
                            ? t("pkg.sourceRemote", { src: v.source })
                            : t("pkg.sourceLocal");
                        return (
                          <div
                            key={`${v.status}-${v.version}`}
                            className="relative rounded-lg border p-3.5 flex flex-wrap items-start justify-between gap-3"
                            style={{ background: "var(--surface)", borderColor: v.pinned ? "var(--lock)" : "var(--border)" }}
                          >
                            <span
                              className="w-2.5 h-2.5 rounded-full absolute -left-[18px] top-4"
                              style={{ background: dotBg }}
                            />
                            <div className="space-y-1 min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-sm font-semibold tabular-nums">v{v.version}</span>
                                <span
                                  className="px-1.5 py-0.5 rounded text-[11px]"
                                  style={
                                    v.status === "available"
                                      ? { background: "var(--warn-soft)", color: "var(--warn)" }
                                      : v.status === "current"
                                        ? { background: "var(--ok-soft)", color: "var(--ok)" }
                                        : { background: "var(--bg)", color: "var(--text-muted)" }
                                  }
                                >
                                  {v.status === "available"
                                    ? t("pkg.verAvailable")
                                    : v.status === "current"
                                      ? t("pkg.verCurrent")
                                      : t("pkg.verInstalled")}
                                </span>
                                {v.pinned && (
                                  <span
                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-medium"
                                    style={{ background: "var(--lock-soft)", color: "var(--lock)" }}
                                  >
                                    <Pin className="w-2.5 h-2.5" />
                                    <span>{t("pkg.pinned")}</span>
                                  </span>
                                )}
                                <span className="text-xs tabular-nums" style={{ color: "var(--text-muted)" }}>
                                  {v.status === "available" ? t("pkg.verAvailable") : v.date}
                                </span>
                                {v.sizeBytes > 0 && (
                                  <span className="text-xs tabular-nums" style={{ color: "var(--text-faint)" }}>
                                    {formatBytes(v.sizeBytes)}
                                  </span>
                                )}
                              </div>
                              <p className="text-xs" style={{ color: "var(--text-muted)" }}>
                                {noteText}
                              </p>
                              <div className="text-[11px]" style={{ color: "var(--text-faint)" }}>
                                {sourceText}
                              </div>
                            </div>

                            <div className="shrink-0">
                              {v.status === "available" ? (
                                <button
                                  type="button"
                                  disabled={!!busyMsg}
                                  onClick={() =>
                                    runAction(`${t("updates.btnUpdate")} ${selectedPkg.name}`, () =>
                                      api.updatePackage(selectedPkg.bucket, selectedPkg.name, v.version),
                                    )
                                  }
                                  className="px-3 py-1.5 rounded-md text-xs font-medium cursor-pointer disabled:opacity-45"
                                  style={{ background: "var(--accent)", color: "var(--accent-fg)" }}
                                >
                                  {t("pkg.btnUpdateVer")}
                                </button>
                              ) : v.status === "current" ? (
                                <span className="text-xs" style={{ color: "var(--text-faint)" }}>
                                  {t("pkg.shimActive")}
                                </span>
                              ) : (
                                <div className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    disabled={!!busyMsg}
                                    onClick={async () => {
                                      await api.togglePinVersion(selectedPkg.name, v.version);
                                      await loadWorkspace(false);
                                      showToast(`v${v.version} · ${v.pinned ? t("pkg.btnPin") : t("pkg.btnPinned")}`);
                                    }}
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border text-xs cursor-pointer disabled:opacity-45"
                                    style={
                                      v.pinned
                                        ? { background: "var(--lock-soft)", borderColor: "var(--lock)", color: "var(--lock)" }
                                        : { background: "var(--bg)", borderColor: "var(--border)", color: "var(--text-muted)" }
                                    }
                                  >
                                    <Pin className="w-3 h-3" />
                                    <span>{v.pinned ? t("pkg.btnPinned") : t("pkg.btnPin")}</span>
                                  </button>
                                  <button
                                    type="button"
                                    disabled={!!busyMsg}
                                    onClick={() =>
                                      runAction(`${selectedPkg.name} -> v${v.version}`, () =>
                                        api.switchPackageVersion(selectedPkg.bucket, selectedPkg.name, v.version),
                                      )
                                    }
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border text-xs cursor-pointer disabled:opacity-45"
                                    style={{ background: "var(--bg)", borderColor: "var(--border)" }}
                                  >
                                    <RotateCcw className="w-3 h-3" />
                                    <span>{t("pkg.btnSwitch")}</span>
                                  </button>
                                  <button
                                    type="button"
                                    disabled={!!busyMsg}
                                    onClick={() =>
                                      runAction(`${t("pkg.btnDelete")} ${selectedPkg.name} v${v.version}`, () =>
                                        api.deletePackageVersion(selectedPkg.bucket, selectedPkg.name, v.version),
                                      )
                                    }
                                    className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-md border text-xs cursor-pointer disabled:opacity-45"
                                    style={{ background: "var(--bg)", borderColor: "var(--border)", color: "var(--err)" }}
                                  >
                                    <Trash2 className="w-3 h-3" />
                                    <span>{t("pkg.btnDelete")}</span>
                                  </button>
                                </div>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                  );
                })()}

                {/* Package History */}
                {detailTab === "history" && (
                  <div
                    className="rounded-lg border overflow-x-auto"
                    style={{ background: "var(--surface)", borderColor: "var(--border)" }}
                  >
                    <table className="w-full text-xs">
                      <thead className="border-b" style={{ borderColor: "var(--border)", color: "var(--text-muted)" }}>
                        <tr>
                          <th className="py-2.5 pl-3.5 text-left font-medium">{t("history.colAction")}</th>
                          <th className="py-2.5 text-left font-medium">{t("history.colVersion")}</th>
                          <th className="py-2.5 text-left font-medium">{t("history.colTime")}</th>
                          <th className="py-2.5 text-left font-medium">{t("history.colMethod")}</th>
                          <th className="py-2.5 text-right font-medium">{t("history.colDuration")}</th>
                          <th className="py-2.5 pr-3.5 text-right font-medium">{t("history.colStatus")}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y" style={{ borderColor: "var(--border)" }}>
                        {(snapshot?.history ?? [])
                          .filter((h) => h.pkgId === selectedPkg.id || h.name === selectedPkg.name)
                          .map((h) => (
                            <tr key={h.id}>
                              <td className="py-2.5 pl-3.5 font-medium">{h.action}</td>
                              <td className="py-2.5 tabular-nums">v{h.version}</td>
                              <td className="py-2.5 tabular-nums" style={{ color: "var(--text-muted)" }}>
                                {h.time}
                              </td>
                              <td className="py-2.5" style={{ color: "var(--text-muted)" }}>
                                {h.method}
                              </td>
                              <td className="py-2.5 text-right tabular-nums" style={{ color: "var(--text-muted)" }}>
                                {formatDuration(h.durationMs)}
                              </td>
                              <td
                                className="py-2.5 pr-3.5 text-right font-medium"
                                style={{ color: h.status === "ok" ? "var(--ok)" : "var(--err)" }}
                              >
                                {h.status === "ok" ? t("history.statusOk") : t("history.statusFail")}
                              </td>
                            </tr>
                          ))}
                      </tbody>
                    </table>
                  </div>
                )}

                {/* Package Info */}
                {detailTab === "info" && (
                  <div
                    className="rounded-lg border divide-y text-xs"
                    style={{ background: "var(--surface)", borderColor: "var(--border)" }}
                  >
                    <InfoRow label={t("pkg.infoInstallDir")} value={<code className="font-mono break-all">{selectedPkg.installPath}</code>} />
                    <InfoRow label={t("pkg.infoBucket")} value={selectedPkg.bucket} />
                    <InfoRow label={t("pkg.infoLicense")} value={selectedPkg.license} />
                    <InfoRow
                      label={t("pkg.infoDepends")}
                      value={selectedPkg.depends.length > 0 ? selectedPkg.depends.join(", ") : t("pkg.infoNone")}
                    />
                    <InfoRow
                      label={t("pkg.infoHomepage")}
                      value={
                        selectedPkg.homepage ? (
                          <button
                            type="button"
                            onClick={() => api.openExternal(selectedPkg.homepage)}
                            className="inline-flex items-center gap-1 hover:underline cursor-pointer"
                            style={{ color: "var(--accent)" }}
                          >
                            <span>{selectedPkg.homepage}</span>
                            <ExternalLink className="w-3 h-3" />
                          </button>
                        ) : (
                          "—"
                        )
                      }
                    />
                    {selectedPkg.notes && (
                      <div className="px-4 py-3 space-y-1">
                        <div style={{ color: "var(--text-muted)" }}>{t("pkg.infoNotes")}</div>
                        <pre className="whitespace-pre-wrap font-mono text-[11px] leading-relaxed">
                          {selectedPkg.notes}
                        </pre>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* BUCKET EXPLORER VIEW */}
            {view === "bucket" && selectedBucket && (
              <div className="max-w-4xl space-y-5">
                <div
                  className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b"
                  style={{ borderColor: "var(--border)" }}
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-1.5 text-xs" style={{ color: "var(--text-faint)" }}>
                      <span>scoop</span>
                      <span>/</span>
                      <span>buckets</span>
                      <span>/</span>
                      <span style={{ color: "var(--text)" }} className="font-medium">
                        {selectedBucket.name}
                      </span>
                    </div>
                    <h1 className="text-xl font-semibold tracking-tight flex items-center gap-2">
                      <span>{selectedBucket.name}</span>
                      <span
                        className="text-xs font-normal px-2 py-0.5 rounded-full border"
                        style={{ background: "var(--surface)", borderColor: "var(--border)", color: "var(--text-muted)" }}
                      >
                        {selectedBucket.branch}
                      </span>
                    </h1>
                    <p className="text-xs break-all" style={{ color: "var(--text-muted)" }}>
                      {selectedBucket.remoteUrl} · {t("bucket.lastCommit", { time: selectedBucket.lastCommitTime })}
                    </p>
                  </div>

                  <div className="flex items-center gap-3 text-xs tabular-nums" style={{ color: "var(--text-muted)" }}>
                    <span
                      className="inline-flex items-center px-2.5 py-1 rounded-full border text-xs tabular-nums"
                      style={{ background: "var(--surface)", borderColor: "var(--border)", color: "var(--text)" }}
                    >
                      {t("bucket.installedOfTotal", {
                        installed: selectedBucket.installedCount,
                        total: selectedBucket.manifestCount,
                      })}
                    </span>
                    <button
                      type="button"
                      disabled={!!busyMsg}
                      onClick={() => openEditBucket(selectedBucket)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border text-xs cursor-pointer disabled:opacity-45"
                      style={{ background: "var(--surface)", borderColor: "var(--border)", color: "var(--text)" }}
                    >
                      <Pencil className="w-3 h-3" />
                      <span>{t("bucket.edit")}</span>
                    </button>
                    {!["main", "extras"].includes(selectedBucket.name) && (
                      <button
                        type="button"
                        disabled={!!busyMsg}
                        onClick={() => setDeleteBucketTarget(selectedBucket)}
                        className="inline-flex items-center gap-1 px-2.5 py-1 rounded border text-xs cursor-pointer disabled:opacity-45"
                        style={{ background: "var(--surface)", borderColor: "var(--border)", color: "var(--err)" }}
                      >
                        <Trash2 className="w-3 h-3" />
                        <span>{t("bucket.remove")}</span>
                      </button>
                    )}
                  </div>
                </div>

                {/* Search by description / functionality */}
                <div className="space-y-3">
                  <div className="relative">
                    <Search
                      className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
                      style={{ color: "var(--text-muted)" }}
                    />
                    <input
                      type="search"
                      value={bucketSearch}
                      onChange={(e) => {
                        setBucketSearch(e.target.value);
                        setCatalogPage(1);
                      }}
                      placeholder={t("bucket.searchPlaceholder")}
                      className="w-full h-9 pl-9 pr-3 rounded-lg border text-xs outline-none"
                      style={{ background: "var(--surface)", borderColor: "var(--border)", color: "var(--text)" }}
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {bucketTags.map((tag) => (
                        <button
                          key={tag}
                          type="button"
                          onClick={() => {
                            setBucketTag(tag);
                            setCatalogPage(1);
                          }}
                          className="px-2.5 py-1 rounded-full border transition-colors cursor-pointer"
                          style={
                            bucketTag === tag
                              ? { background: "var(--accent)", color: "var(--accent-fg)", borderColor: "var(--accent)", fontWeight: 600 }
                              : { background: "var(--surface)", borderColor: "var(--border)", color: "var(--text-muted)" }
                          }
                        >
                          {tag === "all" ? t("bucket.tagAll") : t(`tag.${tag}`)}
                        </button>
                      ))}
                    </div>

                    <div className="flex items-center gap-1">
                      {(
                        [
                          ["all", t("bucket.statusAll")],
                          ["available", t("bucket.statusAvailable")],
                          ["installed", t("bucket.statusInstalled")],
                          ["update", t("bucket.statusUpdate")],
                        ] as const
                      ).map(([k, lbl]) => (
                        <button
                          key={k}
                          type="button"
                          onClick={() => {
                            setBucketStatus(k);
                            setCatalogPage(1);
                          }}
                          className="px-2 py-1 rounded cursor-pointer"
                          style={
                            bucketStatus === k
                              ? { background: "var(--accent-soft)", color: "var(--accent)", fontWeight: 600 }
                              : { color: "var(--text-muted)" }
                          }
                        >
                          {lbl}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {catalogLoading ? (
                  <div className="py-12 text-center text-xs" style={{ color: "var(--text-muted)" }}>
                    {t("bucket.parsing", { n: selectedBucket.manifestCount })}
                  </div>
                ) : (() => {
                  const totalPages = Math.max(1, Math.ceil(filteredCatalog.length / catalogPageSize));
                  const safePage = Math.min(catalogPage, totalPages);
                  const startIdx = (safePage - 1) * catalogPageSize;
                  const pageItems = filteredCatalog.slice(startIdx, startIdx + catalogPageSize);
                  return (
                    <div className="space-y-3">
                      <PaginationBar
                        total={filteredCatalog.length}
                        page={safePage}
                        pageSize={catalogPageSize}
                        onPageChange={setCatalogPage}
                        onPageSizeChange={(sz) => {
                          setCatalogPageSize(sz);
                          setCatalogPage(1);
                        }}
                        t={t}
                      />

                      <div className="space-y-2.5">
                        {pageItems.map((item) => (
                          <div
                            key={item.id}
                            className="rounded-lg border p-3.5 flex flex-wrap items-start justify-between gap-3"
                            style={{ background: "var(--surface)", borderColor: "var(--border)" }}
                          >
                            <div className="space-y-1.5 min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-2">
                                <span className="text-sm font-semibold">{item.name}</span>
                                <span className="text-xs tabular-nums" style={{ color: "var(--text-muted)" }}>
                                  v{item.version}
                                </span>
                                <span className="text-xs" style={{ color: "var(--text-faint)" }}>
                                  {item.license}
                                </span>
                                {item.held && (
                                  <span
                                    className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px]"
                                    style={{ background: "var(--lock-soft)", color: "var(--lock)" }}
                                  >
                                    <Lock className="w-2.5 h-2.5" />
                                    <span>{t("pkg.held")}</span>
                                  </span>
                                )}
                                {item.hasUpdate && (
                                  <span
                                    className="px-1.5 py-0.5 rounded text-[11px]"
                                    style={{ background: "var(--warn-soft)", color: "var(--warn)" }}
                                  >
                                    {t("bucket.statusUpdate")}
                                  </span>
                                )}
                                {item.installed && !item.hasUpdate && (
                                  <span
                                    className="px-1.5 py-0.5 rounded text-[11px]"
                                    style={{ background: "var(--ok-soft)", color: "var(--ok)" }}
                                  >
                                    {t("bucket.statusInstalled")}
                                  </span>
                                )}
                              </div>
                              <p className="text-xs leading-relaxed" style={{ color: "var(--text-muted)" }}>
                                {item.description || t("bucket.noDesc")}
                              </p>
                              <div className="flex flex-wrap items-center gap-1.5">
                                {item.tags.map((tg) => (
                                  <span
                                    key={tg}
                                    className="px-1.5 py-0.5 rounded border text-[11px]"
                                    style={{ background: "var(--bg)", borderColor: "var(--border)", color: "var(--text-muted)" }}
                                  >
                                    {t(`tag.${tg}`)}
                                  </span>
                                ))}
                              </div>
                            </div>

                            <div className="shrink-0 flex items-center gap-2">
                              {item.homepage && (
                                <button
                                  type="button"
                                  onClick={() => api.openExternal(item.homepage)}
                                  className="w-8 h-8 rounded-md border flex items-center justify-center cursor-pointer"
                                  style={{ background: "var(--bg)", borderColor: "var(--border)", color: "var(--text-muted)" }}
                                >
                                  <ExternalLink className="w-3.5 h-3.5" />
                                </button>
                              )}
                              {item.installed ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const found = packages.find((p) => p.name.toLowerCase() === item.name.toLowerCase());
                                    if (found) {
                                      setSelectedPkgId(found.id);
                                      setDetailTab("versions");
                                      setView("package");
                                    }
                                  }}
                                  className="h-8 px-3 rounded-md border text-xs cursor-pointer"
                                  style={{ background: "var(--bg)", borderColor: "var(--border)" }}
                                >
                                  {t("bucket.manage")}
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={!!busyMsg}
                                  onClick={() =>
                                    runAction(
                                      `${t("bucket.install")} ${item.bucket}/${item.name}`,
                                      () => api.installPackage(item.bucket, item.name, item.version),
                                      item.bucket,
                                    )
                                  }
                                  className="h-8 px-3.5 rounded-md text-xs font-medium cursor-pointer disabled:opacity-45"
                                  style={{ background: "var(--accent)", color: "var(--accent-fg)" }}
                                >
                                  {t("bucket.install")}
                                </button>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>

                      {totalPages > 1 && (
                        <PaginationBar
                          total={filteredCatalog.length}
                          page={safePage}
                          pageSize={catalogPageSize}
                          onPageChange={setCatalogPage}
                          t={t}
                        />
                      )}
                    </div>
                  );
                })()}
              </div>
            )}

            {/* GLOBAL HISTORY VIEW */}
            {view === "history" && (
              <div className="max-w-4xl space-y-5">
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <h1 className="text-lg font-semibold tracking-tight">{t("history.title")}</h1>
                    <p className="text-xs mt-0.5" style={{ color: "var(--text-muted)" }}>
                      {t("history.desc")}
                    </p>
                  </div>
                  <input
                    type="search"
                    value={historySearch}
                    onChange={(e) => {
                      setHistorySearch(e.target.value);
                      setHistoryPage(1);
                    }}
                    placeholder={t("history.filterPlaceholder")}
                    className="h-8 w-56 px-3 rounded-md border text-xs outline-none"
                    style={{ background: "var(--surface)", borderColor: "var(--border)", color: "var(--text)" }}
                  />
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <StatCard label={t("history.statTotal")} value={String(snapshot?.history.length ?? 0)} />
                  <StatCard
                    label={t("history.statSuccessRate")}
                    value={
                      snapshot?.history.length
                        ? `${Math.round((snapshot.history.filter((h) => h.status === "ok").length / snapshot.history.length) * 100)}%`
                        : "—"
                    }
                    accent="var(--ok)"
                  />
                  <StatCard label={t("history.statEngine")} value={proxy?.aria2Enabled ? "aria2" : t("history.engineBuiltin")} />
                  <StatCard label={t("history.statProxy")} value={proxy?.configured ?? t("history.proxySystem")} />
                </div>

                <div
                  className="rounded-lg border overflow-x-auto"
                  style={{ background: "var(--surface)", borderColor: "var(--border)" }}
                >
                  <table className="w-full text-xs">
                    <thead className="border-b" style={{ borderColor: "var(--border)", color: "var(--text-muted)" }}>
                      <tr>
                        <th className="py-2.5 pl-3.5 text-left font-medium">{t("history.colApp")}</th>
                        <th className="py-2.5 text-left font-medium">{t("history.colAction")}</th>
                        <th className="py-2.5 text-left font-medium">{t("history.colVersion")}</th>
                        <th className="py-2.5 text-left font-medium">{t("history.colTime")}</th>
                        <th className="py-2.5 text-left font-medium">{t("history.colMethod")}</th>
                        <th className="py-2.5 text-right font-medium">{t("history.colDuration")}</th>
                        <th className="py-2.5 pr-3.5 text-right font-medium">{t("history.colStatus")}</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y" style={{ borderColor: "var(--border)" }}>
                      {filteredHistory
                        .slice((historyPage - 1) * historyPageSize, historyPage * historyPageSize)
                        .map((h) => (
                        <tr key={h.id}>
                          <td className="py-2.5 pl-3.5 font-medium">
                            {h.name}{" "}
                            <span style={{ color: "var(--text-faint)" }} className="font-normal">
                              {h.bucket}
                            </span>
                          </td>
                          <td className="py-2.5" style={{ color: "var(--text-muted)" }}>
                            {h.action}
                          </td>
                          <td className="py-2.5 tabular-nums">{h.version}</td>
                          <td className="py-2.5 tabular-nums" style={{ color: "var(--text-muted)" }}>
                            {h.time}
                          </td>
                          <td className="py-2.5" style={{ color: "var(--text-muted)" }}>
                            {h.method}
                          </td>
                          <td className="py-2.5 text-right tabular-nums" style={{ color: "var(--text-muted)" }}>
                            {formatDuration(h.durationMs)}
                          </td>
                          <td
                            className="py-2.5 pr-3.5 text-right font-medium"
                            style={{ color: h.status === "ok" ? "var(--ok)" : "var(--err)" }}
                          >
                            {h.status === "ok" ? t("history.statusOk") : t("history.statusFail")}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {filteredHistory.length > 0 && (
                  <PaginationBar
                    total={filteredHistory.length}
                    page={Math.min(historyPage, Math.max(1, Math.ceil(filteredHistory.length / historyPageSize)))}
                    pageSize={historyPageSize}
                    onPageChange={setHistoryPage}
                    onPageSizeChange={(sz) => {
                      setHistoryPageSize(sz);
                      setHistoryPage(1);
                    }}
                    t={t}
                  />
                )}
              </div>
            )}

            {/* CLEANUP VIEW */}
            {view === "cleanup" && (
              <div className="max-w-4xl space-y-5">
                <div className="flex flex-wrap items-end justify-between gap-3">
                  <div>
                    <h1 className="text-lg font-semibold tracking-tight">{t("cleanup.title")}</h1>
                    <p className="text-xs mt-0.5" style={{ color: "var(--text-muted)" }}>
                      {t("cleanup.desc")}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={!!busyMsg}
                      onClick={() =>
                        runAction(t("cleanup.pruneAll"), () => api.applyRetentionCleanup(null))
                      }
                      className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border text-xs font-medium cursor-pointer disabled:opacity-45"
                      style={{ background: "var(--surface)", borderColor: "var(--border)" }}
                    >
                      <Sparkles className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} />
                      <span>{t("cleanup.pruneAll")}</span>
                    </button>
                    <button
                      type="button"
                      disabled={!!busyMsg || selectedCleanup.size === 0}
                      onClick={() => {
                        const items = (snapshot?.cleanupItems ?? []).filter((c) => selectedCleanup.has(c.id));
                        const pkgNames = items.filter((i) => i.pkgName).map((i) => i.pkgName!);
                        const clearCache = items.some((i) => i.kind === "cache");
                        runAction(t("cleanup.title"), () => api.cleanupSelected(pkgNames, clearCache));
                      }}
                      className="h-8 px-3.5 rounded-md text-xs font-medium cursor-pointer disabled:opacity-45"
                      style={{ background: "var(--accent)", color: "var(--accent-fg)" }}
                    >
                      {t("cleanup.cleanSelected", {
                        size: formatBytes(
                          (snapshot?.cleanupItems ?? [])
                            .filter((c) => selectedCleanup.has(c.id))
                            .reduce((s, c) => s + c.sizeBytes, 0),
                        ),
                      })}
                    </button>
                  </div>
                </div>

                <div
                  className="rounded-lg border divide-y"
                  style={{ background: "var(--surface)", borderColor: "var(--border)" }}
                >
                  {(snapshot?.cleanupItems ?? []).length === 0 ? (
                    <div className="p-8 text-center text-xs" style={{ color: "var(--ok)" }}>
                      {t("cleanup.empty")}
                    </div>
                  ) : (
                    (snapshot?.cleanupItems ?? []).map((item) => (
                      <label
                        key={item.id}
                        className="flex items-center justify-between gap-3 px-4 py-3 text-xs cursor-pointer"
                      >
                        <span className="flex items-center gap-3 min-w-0">
                          <input
                            type="checkbox"
                            checked={selectedCleanup.has(item.id)}
                            onChange={(e) => {
                              const next = new Set(selectedCleanup);
                              if (e.target.checked) next.add(item.id);
                              else next.delete(item.id);
                              setSelectedCleanup(next);
                            }}
                          />
                          <span className="min-w-0">
                            <span className="flex items-center gap-2">
                              <span className="font-medium">{item.label}</span>
                              <span
                                className="px-1.5 py-0.5 rounded border text-[11px]"
                                style={{ background: "var(--bg)", borderColor: "var(--border)", color: "var(--text-muted)" }}
                              >
                                {item.kind === "cache" ? t("cleanup.kindCache") : t("cleanup.kindOld")}
                              </span>
                            </span>
                            <span className="block font-mono text-[11px] truncate mt-0.5" style={{ color: "var(--text-faint)" }}>
                              {item.path}
                            </span>
                          </span>
                        </span>
                        <span className="tabular-nums font-medium shrink-0">{formatBytes(item.sizeBytes)}</span>
                      </label>
                    ))
                  )}
                </div>
              </div>
            )}

            {/* SETTINGS & SCOOP INITIALIZATION VIEW */}
            {view === "settings" && (
              <div className="max-w-4xl space-y-5">
                <div>
                  <h1 className="text-lg font-semibold tracking-tight">{t("settings.title")}</h1>
                  <p className="text-xs mt-0.5" style={{ color: "var(--text-muted)" }}>
                    {t("settings.desc")}
                  </p>
                </div>

                <div className="flex items-center gap-1 border-b" style={{ borderColor: "var(--border)" }}>
                  {(
                    [
                      ["retention", t("settings.tabRetention")],
                      ["config", t("settings.tabConfig")],
                      ["init", t("settings.tabInit")],
                      ["locale", t("settings.tabLocale")],
                    ] as const
                  ).map(([k, lbl]) => (
                    <button
                      key={k}
                      type="button"
                      onClick={() => setSettingsTab(k)}
                      className="px-3.5 py-2 text-xs font-medium border-b-2 transition-colors cursor-pointer"
                      style={
                        settingsTab === k
                          ? { borderColor: "var(--accent)", color: "var(--accent)" }
                          : { borderColor: "transparent", color: "var(--text-muted)" }
                      }
                    >
                      {lbl}
                    </button>
                  ))}
                </div>

                {/* TAB 1: RETENTION POLICY */}
                {settingsTab === "retention" && retentionDraft && (
                  <div className="space-y-4">
                    <div
                      className="rounded-lg border p-4 space-y-4 text-xs"
                      style={{ background: "var(--surface)", borderColor: "var(--border)" }}
                    >
                      <div className="flex flex-wrap items-center justify-between gap-3">
                        <div>
                          <div className="font-medium text-sm">{t("retention.globalTitle")}</div>
                          <p className="mt-0.5" style={{ color: "var(--text-muted)" }}>
                            {t("retention.globalDesc")}
                          </p>
                        </div>
                        <input
                          type="number"
                          min={0}
                          max={50}
                          value={retentionDraft.defaultKeepVersions}
                          onChange={(e) =>
                            setRetentionDraft({
                              ...retentionDraft,
                              defaultKeepVersions: Math.max(0, Math.min(50, Number(e.target.value) || 0)),
                            })
                          }
                          className="w-20 h-8 px-2.5 rounded-md border text-xs tabular-nums outline-none"
                          style={{ background: "var(--bg)", borderColor: "var(--border)", color: "var(--text)" }}
                        />
                      </div>

                      <label className="flex items-center justify-between gap-3 pt-3 border-t cursor-pointer" style={{ borderColor: "var(--border)" }}>
                        <div>
                          <div className="font-medium">{t("retention.autoTitle")}</div>
                          <div className="mt-0.5" style={{ color: "var(--text-muted)" }}>
                            {t("retention.autoDesc")}
                          </div>
                        </div>
                        <input
                          type="checkbox"
                          checked={retentionDraft.autoCleanupAfterUpdate}
                          onChange={(e) =>
                            setRetentionDraft({ ...retentionDraft, autoCleanupAfterUpdate: e.target.checked })
                          }
                        />
                      </label>

                      <div className="flex flex-wrap items-center gap-2 pt-2">
                        <button
                          type="button"
                          onClick={async () => {
                            const saved = await api.saveRetentionSettings(retentionDraft);
                            setSnapshot((prev) => (prev ? { ...prev, retention: saved } : prev));
                            setRetentionDraft(saved);
                            showToast(t("retention.save"));
                          }}
                          className="h-8 px-3.5 rounded-md font-medium cursor-pointer"
                          style={{ background: "var(--accent)", color: "var(--accent-fg)" }}
                        >
                          {t("retention.save")}
                        </button>
                        <button
                          type="button"
                          disabled={!!busyMsg}
                          onClick={() =>
                            runAction(t("retention.runAll"), () => api.applyRetentionCleanup(null))
                          }
                          className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border cursor-pointer disabled:opacity-45"
                          style={{ background: "var(--bg)", borderColor: "var(--border)" }}
                        >
                          <Sparkles className="w-3.5 h-3.5" style={{ color: "var(--accent)" }} />
                          <span>{t("retention.runAll")}</span>
                        </button>
                      </div>
                    </div>

                    {/* Per-package overrides & pinned summary */}
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                      <div
                        className="rounded-lg border p-4 space-y-2.5"
                        style={{ background: "var(--surface)", borderColor: "var(--border)" }}
                      >
                        <div className="font-medium">{t("retention.overridesTitle")}</div>
                        {Object.keys(retentionDraft.perPackageKeep).length === 0 ? (
                          <div style={{ color: "var(--text-faint)" }}>{t("retention.overridesEmpty")}</div>
                        ) : (
                          <div className="space-y-1.5">
                            {Object.entries(retentionDraft.perPackageKeep).map(([name, cnt]) => (
                              <div key={name} className="flex items-center justify-between gap-2">
                                <button
                                  type="button"
                                  onClick={() => {
                                    const found = packages.find((p) => p.name.toLowerCase() === name);
                                    if (found) {
                                      setSelectedPkgId(found.id);
                                      setDetailTab("versions");
                                      setView("package");
                                    }
                                  }}
                                  className="hover:underline cursor-pointer font-medium"
                                  style={{ color: "var(--accent)" }}
                                >
                                  {name}
                                </button>
                                <span className="tabular-nums" style={{ color: "var(--text-muted)" }}>
                                  {t("retention.keepN", { n: cnt })}
                                </span>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>

                      <div
                        className="rounded-lg border p-4 space-y-2.5"
                        style={{ background: "var(--surface)", borderColor: "var(--border)" }}
                      >
                        <div className="font-medium">{t("retention.pinnedTitle")}</div>
                        {Object.keys(retentionDraft.pinnedVersions).length === 0 ? (
                          <div style={{ color: "var(--text-faint)" }}>{t("retention.pinnedEmpty")}</div>
                        ) : (
                          <div className="space-y-2">
                            {Object.entries(retentionDraft.pinnedVersions).map(([name, vers]) => (
                              <div key={name} className="flex flex-wrap items-center justify-between gap-2">
                                <span className="font-medium">{name}</span>
                                <div className="flex flex-wrap gap-1">
                                  {vers.map((v) => (
                                    <span
                                      key={v}
                                      className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] tabular-nums"
                                      style={{ background: "var(--lock-soft)", color: "var(--lock)" }}
                                    >
                                      <Pin className="w-2.5 h-2.5" />v{v}
                                    </span>
                                  ))}
                                </div>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {/* TAB 2: SCOOP CONFIG.JSON */}
                {settingsTab === "config" && scoopCfgDraft && (
                  <div
                    className="rounded-lg border p-4 space-y-4 text-xs"
                    style={{ background: "var(--surface)", borderColor: "var(--border)" }}
                  >
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="space-y-1">
                        <label style={{ color: "var(--text-muted)" }}>{t("cfg.proxy")}</label>
                        <input
                          type="text"
                          value={scoopCfgDraft.proxy}
                          onChange={(e) => setScoopCfgDraft({ ...scoopCfgDraft, proxy: e.target.value })}
                          placeholder={t("cfg.proxyPlaceholder")}
                          className="w-full h-8 px-2.5 rounded-md border outline-none"
                          style={{ background: "var(--bg)", borderColor: "var(--border)", color: "var(--text)" }}
                        />
                      </div>
                      <div className="space-y-1">
                        <label style={{ color: "var(--text-muted)" }}>{t("cfg.branch")}</label>
                        <input
                          type="text"
                          value={scoopCfgDraft.scoopBranch}
                          onChange={(e) => setScoopCfgDraft({ ...scoopCfgDraft, scoopBranch: e.target.value })}
                          className="w-full h-8 px-2.5 rounded-md border outline-none"
                          style={{ background: "var(--bg)", borderColor: "var(--border)", color: "var(--text)" }}
                        />
                      </div>
                      <div className="sm:col-span-2 space-y-1">
                        <label style={{ color: "var(--text-muted)" }}>{t("cfg.repo")}</label>
                        <input
                          type="url"
                          value={scoopCfgDraft.scoopRepo}
                          onChange={(e) => setScoopCfgDraft({ ...scoopCfgDraft, scoopRepo: e.target.value })}
                          className="w-full h-8 px-2.5 rounded-md border outline-none"
                          style={{ background: "var(--bg)", borderColor: "var(--border)", color: "var(--text)" }}
                        />
                      </div>
                    </div>

                    <div className="space-y-2.5 pt-2 border-t" style={{ borderColor: "var(--border)" }}>
                      <label className="flex items-center justify-between cursor-pointer">
                        <span>{t("cfg.aria2")}</span>
                        <input
                          type="checkbox"
                          checked={scoopCfgDraft.aria2Enabled}
                          onChange={(e) => setScoopCfgDraft({ ...scoopCfgDraft, aria2Enabled: e.target.checked })}
                        />
                      </label>
                      <label className="flex items-center justify-between cursor-pointer">
                        <span>{t("cfg.aria2Warn")}</span>
                        <input
                          type="checkbox"
                          checked={scoopCfgDraft.aria2WarningEnabled}
                          onChange={(e) =>
                            setScoopCfgDraft({ ...scoopCfgDraft, aria2WarningEnabled: e.target.checked })
                          }
                        />
                      </label>
                      <label className="flex items-center justify-between cursor-pointer">
                        <span>{t("cfg.noJunction")}</span>
                        <input
                          type="checkbox"
                          checked={scoopCfgDraft.noJunction}
                          onChange={(e) => setScoopCfgDraft({ ...scoopCfgDraft, noJunction: e.target.checked })}
                        />
                      </label>
                    </div>

                    <div className="flex justify-end pt-2">
                      <button
                        type="button"
                        disabled={!!busyMsg}
                        onClick={() => runAction(t("cfg.save"), () => api.saveScoopConfig(scoopCfgDraft))}
                        className="h-8 px-4 rounded-md font-medium cursor-pointer disabled:opacity-45"
                        style={{ background: "var(--accent)", color: "var(--accent-fg)" }}
                      >
                        {t("cfg.save")}
                      </button>
                    </div>
                  </div>
                )}

                {/* TAB 3: INITIALIZE / INSTALL SCOOP */}
                {settingsTab === "init" && (
                  <div
                    className="rounded-lg border p-4 space-y-4 text-xs"
                    style={{ background: "var(--surface)", borderColor: "var(--border)" }}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b" style={{ borderColor: "var(--border)" }}>
                      <div>
                        <div className="font-medium text-sm">{t("init.title")}</div>
                        <div className="mt-0.5" style={{ color: "var(--text-muted)" }}>
                          {t("init.status")}
                          <strong style={{ color: snapshot?.scoopConfig.installed ? "var(--ok)" : "var(--warn)" }}>
                            {snapshot?.scoopConfig.installed
                              ? t("init.installed", { path: snapshot.scoopConfig.scoopRoot })
                              : t("init.notInstalled")}
                          </strong>
                        </div>
                      </div>
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => setInitOpts({ ...initOpts, installerUrl: "https://get.scoop.sh" })}
                          className="px-2 py-1 rounded border cursor-pointer"
                          style={{ background: "var(--bg)", borderColor: "var(--border)" }}
                        >
                          {t("init.official")}
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setInitOpts({
                              ...initOpts,
                              installerUrl: "https://gh-proxy.com/https://raw.githubusercontent.com/ScoopInstaller/Install/master/install.ps1",
                            })
                          }
                          className="px-2 py-1 rounded border cursor-pointer"
                          style={{ background: "var(--bg)", borderColor: "var(--border)" }}
                        >
                          {t("init.mirror")}
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <div className="space-y-1">
                        <label style={{ color: "var(--text-muted)" }}>{t("init.scoopDir")}</label>
                        <input
                          type="text"
                          value={initOpts.scoopDir}
                          onChange={(e) => setInitOpts({ ...initOpts, scoopDir: e.target.value })}
                          className="w-full h-8 px-2.5 rounded-md border outline-none"
                          style={{ background: "var(--bg)", borderColor: "var(--border)", color: "var(--text)" }}
                        />
                      </div>
                      <div className="space-y-1">
                        <label style={{ color: "var(--text-muted)" }}>{t("init.proxy")}</label>
                        <input
                          type="text"
                          value={initOpts.proxy}
                          onChange={(e) => setInitOpts({ ...initOpts, proxy: e.target.value })}
                          placeholder="127.0.0.1:7890"
                          className="w-full h-8 px-2.5 rounded-md border outline-none"
                          style={{ background: "var(--bg)", borderColor: "var(--border)", color: "var(--text)" }}
                        />
                      </div>
                      <div className="space-y-1">
                        <label style={{ color: "var(--text-muted)" }}>{t("init.globalDir")}</label>
                        <input
                          type="text"
                          value={initOpts.scoopGlobalDir}
                          onChange={(e) => setInitOpts({ ...initOpts, scoopGlobalDir: e.target.value })}
                          className="w-full h-8 px-2.5 rounded-md border outline-none"
                          style={{ background: "var(--bg)", borderColor: "var(--border)", color: "var(--text)" }}
                        />
                      </div>
                      <div className="space-y-1">
                        <label style={{ color: "var(--text-muted)" }}>{t("init.cacheDir")}</label>
                        <input
                          type="text"
                          value={initOpts.scoopCacheDir}
                          onChange={(e) => setInitOpts({ ...initOpts, scoopCacheDir: e.target.value })}
                          className="w-full h-8 px-2.5 rounded-md border outline-none"
                          style={{ background: "var(--bg)", borderColor: "var(--border)", color: "var(--text)" }}
                        />
                      </div>
                      <div className="sm:col-span-2 space-y-1">
                        <label style={{ color: "var(--text-muted)" }}>{t("init.scriptUrl")}</label>
                        <input
                          type="url"
                          value={initOpts.installerUrl}
                          onChange={(e) => setInitOpts({ ...initOpts, installerUrl: e.target.value })}
                          className="w-full h-8 px-2.5 rounded-md border outline-none"
                          style={{ background: "var(--bg)", borderColor: "var(--border)", color: "var(--text)" }}
                        />
                      </div>
                    </div>

                    <div className="space-y-2.5 pt-2 border-t" style={{ borderColor: "var(--border)" }}>
                      <div className="space-y-1.5">
                        <div style={{ color: "var(--text-muted)" }}>{t("init.essentials")}</div>
                        <div className="flex flex-wrap gap-3">
                          {["git", "7zip", "aria2", "innounp", "dark"].map((tool) => {
                            const checked = initOpts.installEssentials.includes(tool);
                            return (
                              <label key={tool} className="inline-flex items-center gap-1.5 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={(e) => {
                                    const next = e.target.checked
                                      ? [...initOpts.installEssentials, tool]
                                      : initOpts.installEssentials.filter((x) => x !== tool);
                                    setInitOpts({ ...initOpts, installEssentials: next });
                                  }}
                                />
                                <span>{tool}</span>
                              </label>
                            );
                          })}
                        </div>
                      </div>

                      <div className="space-y-1.5">
                        <div style={{ color: "var(--text-muted)" }}>{t("init.buckets")}</div>
                        <div className="flex flex-wrap gap-3">
                          {["extras", "versions", "nerd-fonts", "java", "nonportable"].map((b) => {
                            const checked = initOpts.addBuckets.includes(b);
                            return (
                              <label key={b} className="inline-flex items-center gap-1.5 cursor-pointer">
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={(e) => {
                                    const next = e.target.checked
                                      ? [...initOpts.addBuckets, b]
                                      : initOpts.addBuckets.filter((x) => x !== b);
                                    setInitOpts({ ...initOpts, addBuckets: next });
                                  }}
                                />
                                <span>{b}</span>
                              </label>
                            );
                          })}
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-5 pt-1">
                        <label className="inline-flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={initOpts.enableAria2}
                            onChange={(e) => setInitOpts({ ...initOpts, enableAria2: e.target.checked })}
                          />
                          <span>{t("init.enableAria2")}</span>
                        </label>
                        <label className="inline-flex items-center gap-1.5 cursor-pointer">
                          <input
                            type="checkbox"
                            checked={initOpts.runAsAdmin}
                            onChange={(e) => setInitOpts({ ...initOpts, runAsAdmin: e.target.checked })}
                          />
                          <span>{t("init.runAsAdmin")}</span>
                        </label>
                      </div>
                    </div>

                    <div className="flex justify-end pt-2">
                      <button
                        type="button"
                        disabled={!!busyMsg}
                        onClick={() => runAction(t("init.title"), () => api.initializeScoop(initOpts))}
                        className="h-8 px-4 rounded-md font-medium cursor-pointer disabled:opacity-45"
                        style={{ background: "var(--accent)", color: "var(--accent-fg)" }}
                      >
                        {snapshot?.scoopConfig.installed ? t("init.reinit") : t("init.start")}
                      </button>
                    </div>
                  </div>
                )}

                {/* TAB 4: LANGUAGE & CUSTOM JSON HOT-RELOAD */}
                {settingsTab === "locale" && (
                  <div
                    className="rounded-lg border p-4 space-y-4 text-xs"
                    style={{ background: "var(--surface)", borderColor: "var(--border)" }}
                  >
                    <div>
                      <div className="font-medium text-sm">{t("locale.title")}</div>
                      <p className="mt-0.5" style={{ color: "var(--text-muted)" }}>
                        {t("locale.desc")}
                      </p>
                    </div>

                    <div className="flex flex-wrap gap-2">
                      {BUILTIN_LOCALES.map((l) => (
                        <button
                          key={l.code}
                          type="button"
                          onClick={() => setLocale(l.code)}
                          className="px-3 py-1.5 rounded-md border cursor-pointer"
                          style={
                            locale === l.code
                              ? { background: "var(--accent)", color: "var(--accent-fg)", borderColor: "var(--accent)", fontWeight: 600 }
                              : { background: "var(--bg)", borderColor: "var(--border)", color: "var(--text)" }
                          }
                        >
                          {l.name} ({l.code})
                        </button>
                      ))}
                      {customLocales
                        .filter((c) => !BUILTIN_LOCALES.some((b) => b.code === c.code))
                        .map((c) => (
                          <button
                            key={c.code}
                            type="button"
                            onClick={() => setLocale(c.code)}
                            className="px-3 py-1.5 rounded-md border cursor-pointer"
                            style={
                              locale === c.code
                                ? { background: "var(--accent)", color: "var(--accent-fg)", borderColor: "var(--accent)", fontWeight: 600 }
                                : { background: "var(--bg)", borderColor: "var(--border)", color: "var(--text)" }
                            }
                          >
                            {c.name} ({c.code})
                          </button>
                        ))}
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-2 border-t" style={{ borderColor: "var(--border)" }}>
                      <button
                        type="button"
                        onClick={() => reloadCustomLocales(true)}
                        className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md font-medium cursor-pointer"
                        style={{ background: "var(--accent)", color: "var(--accent-fg)" }}
                      >
                        <RefreshCw className="w-3.5 h-3.5" />
                        <span>{t("locale.reload")}</span>
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          try {
                            const dir = await api.exportLocaleTemplate(buildLocaleTemplateJson());
                            await api.openFolder(dir);
                            showToast("已导出 _template.json 并打开 locales 目录");
                          } catch (e) {
                            showToast(`导出失败: ${String(e)}`);
                          }
                        }}
                        className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border cursor-pointer"
                        style={{ background: "var(--bg)", borderColor: "var(--border)" }}
                      >
                        <FolderOpen className="w-3.5 h-3.5" />
                        <span>{t("locale.exportTemplate")}</span>
                      </button>
                    </div>

                    <div className="space-y-2 pt-2 border-t" style={{ borderColor: "var(--border)" }}>
                      <div className="font-medium">{t("locale.customPacks")} ({customLocales.length})</div>
                      {customLocales.length === 0 ? (
                        <p style={{ color: "var(--text-faint)" }}>{t("locale.noCustom")}</p>
                      ) : (
                        <div className="space-y-1.5">
                          {customLocales.map((c) => (
                            <div
                              key={c.code}
                              className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded border"
                              style={{ background: "var(--bg)", borderColor: "var(--border)" }}
                            >
                              <span className="font-medium">
                                {c.name} <span style={{ color: "var(--text-faint)" }}>({c.code})</span>
                              </span>
                              <span className="font-mono text-[11px] truncate" style={{ color: "var(--text-muted)" }}>
                                {Object.keys(c.messages).length} keys
                              </span>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>

          {/* Live Download Progress Strip (real-time aria2 \r updates) */}
          {progress && progress.active && (
            <div
              className="shrink-0 px-4 py-2 border-t space-y-1.5 text-xs"
              style={{ background: "var(--surface)", borderColor: "var(--border)" }}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 tabular-nums">
                <span className="flex items-center gap-2 font-medium">
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" style={{ color: "var(--accent)" }} />
                  <span>{busyMsg ?? t("progress.downloading")}</span>
                  {progress.percent !== null && (
                    <span style={{ color: "var(--accent)" }}>{progress.percent}%</span>
                  )}
                </span>
                <span className="flex items-center gap-3" style={{ color: "var(--text-muted)" }}>
                  {progress.downloaded && progress.total && (
                    <span>
                      {progress.downloaded} / {progress.total}
                    </span>
                  )}
                  {progress.speed && <span style={{ color: "var(--ok)" }}>{progress.speed}</span>}
                  {progress.eta && <span>ETA {progress.eta}</span>}
                </span>
              </div>
              <div className="w-full h-1.5 rounded-full overflow-hidden" style={{ background: "var(--bg)" }}>
                <div
                  className="h-full rounded-full transition-all duration-150"
                  style={{
                    width: `${progress.percent ?? 15}%`,
                    background: "var(--accent)",
                  }}
                />
              </div>
            </div>
          )}

          {/* Horizontal Resizer for Console Drawer */}
          {consoleOpen && (
            <div
              className={`resizer-h ${draggingPane === "console" ? "dragging" : ""}`}
              onMouseDown={() => setDraggingPane("console")}
              title="上下拖拽调整日志面板高度"
            />
          )}

          {/* Bottom Collapsible Live Console Drawer */}
          <section
            className={`shrink-0 ${consoleOpen ? "" : "border-t"}`}
            style={{ background: "var(--sidebar)", borderColor: "var(--border)" }}
          >
            <button
              type="button"
              onClick={() => setConsoleOpen((o) => !o)}
              className="w-full flex items-center justify-between px-4 py-2 text-xs cursor-pointer"
            >
              <span className="flex items-center gap-2 min-w-0">
                <Terminal className="w-3.5 h-3.5 shrink-0" style={{ color: "var(--accent)" }} />
                <span className="font-medium shrink-0">{t("console.title")}</span>
                <span className="truncate" style={{ color: "var(--text-muted)" }}>
                  {logs.length > 0 ? logs[logs.length - 1].message : t("console.ready")}
                </span>
              </span>
              <span className="flex items-center gap-2 shrink-0" style={{ color: "var(--text-faint)" }}>
                <span>{t("console.count", { n: logs.length })}</span>
                <ChevronDown className={`w-3.5 h-3.5 transition-transform ${consoleOpen ? "" : "rotate-180"}`} />
              </span>
            </button>

            {consoleOpen && (
              <div
                className="border-t px-4 py-2.5 font-mono text-[11px] leading-relaxed overflow-y-auto thin-scroll space-y-1"
                style={{ height: `${consoleHeight}px`, background: "var(--bg)", borderColor: "var(--border)" }}
              >
                {logs.map((l, idx) => (
                  <div key={idx} className="flex gap-2">
                    <span className="shrink-0 tabular-nums" style={{ color: "var(--text-faint)" }}>
                      {l.time}
                    </span>
                    <span
                      className="break-all"
                      style={{
                        color:
                          l.level === "ok"
                            ? "var(--ok)"
                            : l.level === "err"
                              ? "var(--err)"
                              : l.level === "warn"
                                ? "var(--warn)"
                                : "var(--text-muted)",
                      }}
                    >
                      {l.message}
                    </span>
                  </div>
                ))}
                <div ref={consoleEndRef} />
              </div>
            )}
          </section>
        </main>
      </div>

      {/* Add Custom Bucket Modal */}
      {addModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setAddModalOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-xl border shadow-2xl overflow-hidden"
            style={{ background: "var(--surface)", borderColor: "var(--border)" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              className="flex items-center justify-between px-4 py-3 border-b"
              style={{ borderColor: "var(--border)" }}
            >
              <div>
                <h2 className="text-sm font-semibold">{t("modal.addBucketTitle")}</h2>
                <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                  {t("modal.addBucketDesc")}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setAddModalOpen(false)}
                className="p-1 rounded cursor-pointer"
                style={{ color: "var(--text-muted)" }}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3.5 text-xs">
              <div className="space-y-1.5">
                <div style={{ color: "var(--text-muted)" }}>{t("modal.presets")}</div>
                <div className="flex flex-wrap gap-1.5">
                  {BUCKET_PRESETS.map((p) => (
                    <button
                      key={p.name}
                      type="button"
                      onClick={() => {
                        setNewBucketName(p.name);
                        setNewBucketUrl(p.url);
                      }}
                      className="px-2.5 py-1 rounded border cursor-pointer"
                      style={{ background: "var(--bg)", borderColor: "var(--border)" }}
                    >
                      {p.name}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1">
                <label className="block" style={{ color: "var(--text-muted)" }}>
                  {t("modal.bucketName")}
                </label>
                <input
                  type="text"
                  value={newBucketName}
                  onChange={(e) => setNewBucketName(e.target.value)}
                  placeholder="versions / my-tools"
                  className="w-full h-8 px-2.5 rounded-md border outline-none"
                  style={{ background: "var(--bg)", borderColor: "var(--border)", color: "var(--text)" }}
                />
              </div>

              <div className="space-y-1">
                <label className="block" style={{ color: "var(--text-muted)" }}>
                  {t("modal.bucketUrl")}
                </label>
                <input
                  type="url"
                  value={newBucketUrl}
                  onChange={(e) => setNewBucketUrl(e.target.value)}
                  placeholder="https://github.com/user/scoop-bucket"
                  className="w-full h-8 px-2.5 rounded-md border outline-none"
                  style={{ background: "var(--bg)", borderColor: "var(--border)", color: "var(--text)" }}
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setAddModalOpen(false)}
                  className="h-8 px-3 rounded-md border cursor-pointer"
                  style={{ background: "var(--bg)", borderColor: "var(--border)" }}
                >
                  {t("modal.cancel")}
                </button>
                <button
                  type="button"
                  onClick={handleAddBucket}
                  className="h-8 px-3.5 rounded-md font-medium cursor-pointer"
                  style={{ background: "var(--accent)", color: "var(--accent-fg)" }}
                >
                  {t("modal.confirm")}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Edit Bucket Modal */}
      {editBucketTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setEditBucketTarget(null)}
        >
          <div
            className="w-full max-w-md rounded-xl border shadow-2xl overflow-hidden"
            style={{ background: "var(--surface)", borderColor: "var(--border)" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div
              className="flex items-center justify-between px-4 py-3 border-b"
              style={{ borderColor: "var(--border)" }}
            >
              <div>
                <h2 className="text-sm font-semibold">{t("modal.editBucketTitle")}</h2>
                <p className="text-[11px]" style={{ color: "var(--text-muted)" }}>
                  {t("modal.editBucketDesc")}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditBucketTarget(null)}
                className="p-1 rounded cursor-pointer"
                style={{ color: "var(--text-muted)" }}
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 space-y-3.5 text-xs">
              <div className="space-y-1">
                <label className="block" style={{ color: "var(--text-muted)" }}>
                  {t("modal.bucketName")}
                </label>
                <input
                  type="text"
                  disabled={["main", "extras"].includes(editBucketTarget.name)}
                  value={editBucketName}
                  onChange={(e) => setEditBucketName(e.target.value)}
                  className="w-full h-8 px-2.5 rounded-md border outline-none disabled:opacity-60"
                  style={{ background: "var(--bg)", borderColor: "var(--border)", color: "var(--text)" }}
                />
                {["main", "extras"].includes(editBucketTarget.name) && (
                  <p className="text-[11px]" style={{ color: "var(--text-faint)" }}>
                    {t("modal.coreNameHint")}
                  </p>
                )}
              </div>

              <div className="space-y-1">
                <label className="block" style={{ color: "var(--text-muted)" }}>
                  {t("modal.bucketUrl")}
                </label>
                <input
                  type="url"
                  value={editBucketUrl}
                  onChange={(e) => setEditBucketUrl(e.target.value)}
                  className="w-full h-8 px-2.5 rounded-md border outline-none"
                  style={{ background: "var(--bg)", borderColor: "var(--border)", color: "var(--text)" }}
                />
              </div>

              <div className="space-y-1">
                <label className="block" style={{ color: "var(--text-muted)" }}>
                  {t("modal.bucketBranch")}
                </label>
                <input
                  type="text"
                  value={editBucketBranch}
                  onChange={(e) => setEditBucketBranch(e.target.value)}
                  placeholder="master / main"
                  className="w-full h-8 px-2.5 rounded-md border outline-none"
                  style={{ background: "var(--bg)", borderColor: "var(--border)", color: "var(--text)" }}
                />
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setEditBucketTarget(null)}
                  className="h-8 px-3 rounded-md border cursor-pointer"
                  style={{ background: "var(--bg)", borderColor: "var(--border)" }}
                >
                  {t("modal.cancel")}
                </button>
                <button
                  type="button"
                  onClick={handleSaveEditBucket}
                  className="h-8 px-3.5 rounded-md font-medium cursor-pointer"
                  style={{ background: "var(--accent)", color: "var(--accent-fg)" }}
                >
                  {t("modal.save")}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Confirm Delete Bucket Modal */}
      {deleteBucketTarget && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
          onClick={() => setDeleteBucketTarget(null)}
        >
          <div
            className="w-full max-w-sm rounded-xl border shadow-2xl overflow-hidden"
            style={{ background: "var(--surface)", borderColor: "var(--border)" }}
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b" style={{ borderColor: "var(--border)" }}>
              <h2 className="text-sm font-semibold">{t("modal.delBucketTitle")}</h2>
            </div>
            <div className="p-4 space-y-3 text-xs">
              <p className="leading-relaxed" style={{ color: "var(--text-muted)" }}>
                {t("modal.delBucketDesc", { name: deleteBucketTarget.name })}
              </p>
              {deleteBucketTarget.installedCount > 0 && (
                <div
                  className="px-3 py-2 rounded-md border"
                  style={{ background: "var(--warn-soft)", borderColor: "var(--warn)", color: "var(--warn)" }}
                >
                  {t("modal.delBucketUsedWarn", { n: deleteBucketTarget.installedCount })}
                </div>
              )}
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setDeleteBucketTarget(null)}
                  className="h-8 px-3 rounded-md border cursor-pointer"
                  style={{ background: "var(--bg)", borderColor: "var(--border)" }}
                >
                  {t("modal.cancel")}
                </button>
                <button
                  type="button"
                  onClick={handleConfirmDeleteBucket}
                  className="h-8 px-3.5 rounded-md font-medium cursor-pointer"
                  style={{ background: "var(--err)", color: "#fff" }}
                >
                  {t("modal.delConfirm")}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Toast */}
      {toast && (
        <div
          className="fixed bottom-12 right-4 z-50 px-3.5 py-2 rounded-lg border text-xs shadow-lg"
          style={{ background: "var(--surface)", borderColor: "var(--border)", color: "var(--text)" }}
        >
          {toast}
        </div>
      )}
    </div>
  );
}

function SidebarRootBtn({
  active,
  onClick,
  icon,
  label,
  badge,
}: {
  active: boolean;
  onClick: () => void;
  icon: React.ReactNode;
  label: string;
  badge: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="w-full flex items-center justify-between px-2.5 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer"
      style={active ? { background: "var(--accent-soft)", color: "var(--accent)" } : { color: "var(--text)" }}
    >
      <span className="flex items-center gap-2">
        {icon}
        <span>{label}</span>
      </span>
      {badge}
    </button>
  );
}

function StatCard({ label, value, accent }: { label: string; value: string; accent?: string }) {
  return (
    <div className="rounded-lg border p-3" style={{ background: "var(--surface)", borderColor: "var(--border)" }}>
      <div className="text-[11px]" style={{ color: "var(--text-muted)" }}>
        {label}
      </div>
      <div className="text-base font-semibold tabular-nums mt-1 truncate" style={{ color: accent ?? "var(--text)" }}>
        {value}
      </div>
    </div>
  );
}

function InfoRow({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="px-4 py-3 flex flex-wrap justify-between gap-2">
      <span style={{ color: "var(--text-muted)" }}>{label}</span>
      <span>{value}</span>
    </div>
  );
}

function PaginationBar({
  total,
  page,
  pageSize,
  onPageChange,
  onPageSizeChange,
  t,
}: {
  total: number;
  page: number;
  pageSize: number;
  onPageChange: (p: number) => void;
  onPageSizeChange?: (sz: number) => void;
  t: (key: string, vars?: Record<string, string | number>) => string;
}) {
  const totalPages = Math.max(1, Math.ceil(total / pageSize));
  const pages: (number | "...")[] = [];
  if (totalPages <= 7) {
    for (let i = 1; i <= totalPages; i++) pages.push(i);
  } else {
    pages.push(1);
    if (page > 3) pages.push("...");
    for (let i = Math.max(2, page - 1); i <= Math.min(totalPages - 1, page + 1); i++) {
      pages.push(i);
    }
    if (page < totalPages - 2) pages.push("...");
    pages.push(totalPages);
  }

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
      <div className="flex items-center gap-2 tabular-nums" style={{ color: "var(--text-muted)" }}>
        <span>{t("page.summary", { total, page, totalPages })}</span>
        {onPageSizeChange && (
          <select
            value={pageSize}
            onChange={(e) => onPageSizeChange(Number(e.target.value))}
            className="h-7 px-1.5 rounded border text-xs outline-none cursor-pointer"
            style={{ background: "var(--surface)", borderColor: "var(--border)", color: "var(--text)" }}
          >
            {[5, 10, 20, 50, 100].map((sz) => (
              <option key={sz} value={sz}>
                {t("page.perPage", { n: sz })}
              </option>
            ))}
          </select>
        )}
      </div>

      <div className="flex items-center gap-1">
        <button
          type="button"
          disabled={page <= 1}
          onClick={() => onPageChange(page - 1)}
          className="inline-flex items-center justify-center w-7 h-7 rounded border cursor-pointer disabled:opacity-40 disabled:cursor-default"
          style={{ background: "var(--surface)", borderColor: "var(--border)" }}
          aria-label="上一页"
        >
          <ChevronLeft className="w-3.5 h-3.5" />
        </button>

        {pages.map((p, idx) =>
          p === "..." ? (
            <span key={`e-${idx}`} className="px-1.5" style={{ color: "var(--text-faint)" }}>
              …
            </span>
          ) : (
            <button
              key={p}
              type="button"
              onClick={() => onPageChange(p)}
              className="min-w-7 h-7 px-2 rounded border tabular-nums cursor-pointer"
              style={
                p === page
                  ? { background: "var(--accent)", color: "var(--accent-fg)", borderColor: "var(--accent)", fontWeight: 600 }
                  : { background: "var(--surface)", borderColor: "var(--border)", color: "var(--text)" }
              }
            >
              {p}
            </button>
          ),
        )}

        <button
          type="button"
          disabled={page >= totalPages}
          onClick={() => onPageChange(page + 1)}
          className="inline-flex items-center justify-center w-7 h-7 rounded border cursor-pointer disabled:opacity-40 disabled:cursor-default"
          style={{ background: "var(--surface)", borderColor: "var(--border)" }}
          aria-label="下一页"
        >
          <ChevronRight className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );
}
