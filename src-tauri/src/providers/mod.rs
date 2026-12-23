pub mod scoop;

use crate::models::{BucketInfo, CatalogPackage, CleanupItem, InstalledPackage, ProxyStatus};

/// Unified abstraction for package manager backends.
/// Currently implemented by `ScoopProvider`; structured so a future `BrewProvider`
/// (macOS / Linux / WSL2 Homebrew) can plug into the same tree UI and history store.
pub trait PackageProvider: Send + Sync {
    #[allow(dead_code)]
    fn id(&self) -> &'static str;
    fn probe_proxy(&self) -> ProxyStatus;
    fn list_buckets(&self) -> Vec<BucketInfo>;
    fn list_installed(&self) -> Vec<InstalledPackage>;
    fn browse_bucket(&self, bucket_name: &str) -> Result<Vec<CatalogPackage>, String>;
    fn scan_cleanup(&self) -> Vec<CleanupItem>;
}
