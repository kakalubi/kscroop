# kscroop

A fast, lightweight, tree-structured desktop GUI for the [Scoop](https://scoop.sh) package manager on Windows, built with **Rust + Tauri v2 + React + Tailwind CSS**.

## Features

- **Proxy-Safe Bucket Refresh**: Uses system `git.exe` concurrently across all buckets (inheriting `~/.gitconfig` and Scoop `proxy` config) with live TCP proxy health probing — no libgit2 proxy hangs.
- **Tree-Structured Workbench**: Expandable bucket directory tree with installed/total capsule counters, resizable sidebar & console panes, and light/dark theme persistence.
- **Bucket Catalog & Discovery**: Browse all manifests in any bucket with pagination (`5 / 10 / 20 / 50 / 100` per page), search by name/description/tag, filter by status, and add custom buckets.
- **Version Timeline & Retention Policy**:
  - One-click version switching (`scoop reset`) and individual old-version deletion.
  - Three-tier retention policy: global default keep count, per-app override, and per-version **Pin** protection from auto-pruning.
  - Non-destructive bucket switching when an app exists in multiple buckets (updates install metadata without uninstalling or touching `persist`).
- **Real-Time Download Progress**: Splits child process stdout/stderr on both `\r` and `\n` to render live `aria2` download progress, speed, and ETA.
- **Scoop Setup & Config Center**: Initialize Scoop from scratch (custom directories, proxy, mirrors, essentials, buckets) or edit `config.json` directly.
- **i18n + Hot-Reloadable Locales**: Built-in `简体中文`, `English`, and `日本語`, plus hot-reloadable user `.json` locale packs.

## Install via Scoop

```powershell
scoop bucket add kakalubi https://github.com/kakalubi/scoop-bucket
scoop install kakalubi/kscroop
```

## Development

```bash
pnpm install
pnpm tauri dev
```

## Build

```bash
pnpm tauri build --no-bundle
```

## License

MIT
