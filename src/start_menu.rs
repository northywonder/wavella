//! Windows takes the name and icon on its media card from the Start menu shortcut that
//! carries our app id; without one the card says "Unknown app".

use std::{
    ffi::OsString,
    os::windows::ffi::OsStringExt,
    path::{Path, PathBuf},
};
use windows::{
    core::{Interface, Result, GUID, HSTRING, PROPVARIANT},
    Win32::{
        Storage::EnhancedStorage::PKEY_AppUserModel_ID,
        System::Com::{
            CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, IPersistFile,
            CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, STGM_READ, STGM_READWRITE,
        },
        UI::Shell::{
            FOLDERID_Desktop, FOLDERID_Programs, IShellLinkW, PropertiesSystem::IPropertyStore,
            SHChangeNotify, SHGetKnownFolderPath, ShellLink, KNOWN_FOLDER_FLAG,
            SHCNE_ASSOCCHANGED, SHCNE_DELETE, SHCNE_RENAMEITEM, SHCNE_UPDATEDIR, SHCNE_UPDATEITEM,
            SHCNF_FLUSHNOWAIT, SHCNF_IDLIST, SHCNF_PATHW,
        },
    },
};

pub const APP_ID: &str = "YTMusic.Desktop";
const SHORTCUT_NAME: &str = "Wavella.lnk";
const LEGACY_SHORTCUT_NAME: &str = "YT Wave Music.lnk";

pub fn spawn_registration() {
    let _ = std::thread::Builder::new().spawn(|| unsafe {
        if CoInitializeEx(None, COINIT_APARTMENTTHREADED).is_err() {
            return;
        }
        if let Ok(exe) = std::env::current_exe() {
            if let Some(dir) = known_dir(&FOLDERID_Programs) {
                let _ = register_in_dir(&dir, &exe);
            }
            if let Some(dir) = known_dir(&FOLDERID_Desktop) {
                rename_desktop_link(&dir, &exe);
                refresh_icon(&dir.join(SHORTCUT_NAME));
            }
            // An update swaps the file in place; without this Explorer keeps the old icon
            refresh_icon(&exe);
            if let Some(marker) = super::data_dir()
                .parent()
                .map(|p| p.join("icon_refresh_version.txt"))
            {
                if needs_icon_refresh(&marker, env!("CARGO_PKG_VERSION")) {
                    SHChangeNotify(SHCNE_ASSOCCHANGED, SHCNF_IDLIST | SHCNF_FLUSHNOWAIT, None, None);
                    if let Some(parent) = marker.parent() {
                        let _ = std::fs::create_dir_all(parent);
                    }
                    let _ = std::fs::write(&marker, env!("CARGO_PKG_VERSION"));
                }
            }
        }
        CoUninitialize();
    });
}

fn needs_icon_refresh(marker: &Path, version: &str) -> bool {
    std::fs::read_to_string(marker)
        .map(|v| v.trim() != version)
        .unwrap_or(true)
}

unsafe fn register_in_dir(dir: &Path, exe: &Path) -> Result<bool> {
    let lnk = dir.join(SHORTCUT_NAME);
    migrate_legacy(&dir.join(LEGACY_SHORTCUT_NAME), &lnk);
    register(&lnk, exe)
}

/// Removes or renames the old "YT Wave Music.lnk" when it carries our APP_ID,
/// so Windows does not keep showing the former name on the media card.
unsafe fn migrate_legacy(old_lnk: &Path, new_lnk: &Path) {
    if !old_lnk.exists() {
        return;
    }
    let Ok(link) = CoCreateInstance::<_, IShellLinkW>(&ShellLink, None, CLSCTX_INPROC_SERVER) else {
        return;
    };
    let Ok(file) = link.cast::<IPersistFile>() else {
        return;
    };
    if file.Load(&HSTRING::from(old_lnk.as_os_str()), STGM_READ).is_err() {
        return;
    }
    let Ok(store) = link.cast::<IPropertyStore>() else {
        return;
    };
    let is_ours = store
        .GetValue(&PKEY_AppUserModel_ID)
        .map(|v| v.to_string() == APP_ID)
        .unwrap_or(false);
    drop(store);
    drop(file);
    drop(link);
    if !is_ours {
        return;
    }
    if !new_lnk.exists() {
        if std::fs::rename(old_lnk, new_lnk).is_ok() {
            notify_rename(old_lnk, new_lnk);
        }
    } else if std::fs::remove_file(old_lnk).is_ok() {
        notify_delete(old_lnk);
    }
}

/// A desktop shortcut with the former name gets the new one, but only when it starts
/// this very program. A name the user chose is never touched.
unsafe fn rename_desktop_link(dir: &Path, exe: &Path) {
    let (old, new) = (dir.join(LEGACY_SHORTCUT_NAME), dir.join(SHORTCUT_NAME));
    if !old.exists() || new.exists() {
        return;
    }
    let target = || -> Result<PathBuf> {
        let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
        link.cast::<IPersistFile>()?.Load(&HSTRING::from(old.as_os_str()), STGM_READ)?;
        target_of(&link)
    };
    let same = |p: PathBuf| match (p.canonicalize(), exe.canonicalize()) {
        (Ok(a), Ok(b)) => a == b,
        _ => false,
    };
    if target().map(same).unwrap_or(false) && std::fs::rename(&old, &new).is_ok() {
        notify_rename(&old, &new);
    }
}

unsafe fn notify_rename(old: &Path, new: &Path) {
    let old_w = HSTRING::from(old.as_os_str());
    let new_w = HSTRING::from(new.as_os_str());
    SHChangeNotify(
        SHCNE_RENAMEITEM,
        SHCNF_PATHW,
        Some(old_w.as_ptr() as *const _),
        Some(new_w.as_ptr() as *const _),
    );
    if let Some(dir) = new.parent().or_else(|| old.parent()) {
        let dir_w = HSTRING::from(dir.as_os_str());
        SHChangeNotify(SHCNE_UPDATEDIR, SHCNF_PATHW, Some(dir_w.as_ptr() as *const _), None);
    }
}

unsafe fn notify_delete(path: &Path) {
    let path_w = HSTRING::from(path.as_os_str());
    SHChangeNotify(SHCNE_DELETE, SHCNF_PATHW, Some(path_w.as_ptr() as *const _), None);
    if let Some(dir) = path.parent() {
        let dir_w = HSTRING::from(dir.as_os_str());
        SHChangeNotify(SHCNE_UPDATEDIR, SHCNF_PATHW, Some(dir_w.as_ptr() as *const _), None);
    }
}

unsafe fn refresh_icon(path: &Path) {
    let name = HSTRING::from(path.as_os_str());
    SHChangeNotify(SHCNE_UPDATEITEM, SHCNF_PATHW, Some(name.as_ptr() as *const _), None);
}

unsafe fn known_dir(id: &GUID) -> Option<PathBuf> {
    let raw = SHGetKnownFolderPath(id, KNOWN_FOLDER_FLAG(0), None).ok()?;
    let dir = raw.to_string().ok();
    CoTaskMemFree(Some(raw.0 as *const _));
    dir.map(PathBuf::from)
}

unsafe fn target_of(link: &IShellLinkW) -> Result<PathBuf> {
    let mut buf = [0u16; 1024];
    link.GetPath(&mut buf, std::ptr::null_mut(), 0)?;
    let len = buf.iter().position(|c| *c == 0).unwrap_or(buf.len());
    Ok(PathBuf::from(OsString::from_wide(&buf[..len])))
}

/// False only when the program is really gone. On a drive or share that is not
/// connected right now it may still be there.
fn may_exist(target: &Path) -> bool {
    let root_reachable = target.ancestors().last().is_some_and(Path::exists);
    target.is_absolute() && (!root_reachable || target.is_file())
}

/// Creates the shortcut or adds the missing app id. A shortcut that already works is
/// left alone, also when it starts another copy of the app. Returns whether the file
/// was written.
unsafe fn register(lnk: &Path, exe: &Path) -> Result<bool> {
    let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER)?;
    let file: IPersistFile = link.cast()?;
    let store: IPropertyStore = link.cast()?;
    let lnk_name = HSTRING::from(lnk.as_os_str());

    let mut target_works = false;
    // A damaged shortcut does not load and is written again
    if lnk.exists() && file.Load(&lnk_name, STGM_READ).is_ok() {
        target_works = may_exist(&target_of(&link)?);
        if target_works && store.GetValue(&PKEY_AppUserModel_ID)?.to_string() == APP_ID {
            return Ok(false);
        }
        file.Load(&lnk_name, STGM_READWRITE)?;
    }
    if !target_works {
        let exe_name = HSTRING::from(exe.as_os_str());
        link.SetPath(&exe_name)?;
        link.SetIconLocation(&exe_name, 0)?;
        if let Some(dir) = exe.parent() {
            link.SetWorkingDirectory(&HSTRING::from(dir.as_os_str()))?;
        }
    }
    store.SetValue(&PKEY_AppUserModel_ID, &PROPVARIANT::from(APP_ID))?;
    store.Commit()?;
    file.Save(&lnk_name, true)?;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;

    unsafe fn read(lnk: &Path) -> (PathBuf, String) {
        let link: IShellLinkW = CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).unwrap();
        let file: IPersistFile = link.cast().unwrap();
        file.Load(&HSTRING::from(lnk.as_os_str()), STGM_READ).unwrap();
        let store: IPropertyStore = link.cast().unwrap();
        let id = store.GetValue(&PKEY_AppUserModel_ID).unwrap().to_string();
        (target_of(&link).unwrap(), id)
    }

    #[test]
    fn icon_refresh_runs_once_per_version() {
        let dir = std::env::temp_dir().join(format!("ytw-icon-ver-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        std::fs::create_dir_all(&dir).unwrap();
        let marker = dir.join("icon_refresh_version.txt");

        assert!(needs_icon_refresh(&marker, "4.0.0"));
        std::fs::write(&marker, "4.0.0").unwrap();
        assert!(!needs_icon_refresh(&marker, "4.0.0"));
        assert!(needs_icon_refresh(&marker, "4.0.1"));

        let _ = std::fs::remove_dir_all(&dir);
    }

    #[test]
    fn unreachable_drives_do_not_count_as_missing() {
        let free = (b'D'..=b'Z').map(|d| format!("{}:\\", d as char)).find(|r| !Path::new(r).exists());
        assert!(may_exist(&PathBuf::from(free.unwrap()).join("app.exe")));
        assert!(!may_exist(&std::env::temp_dir().join("ytw-no-such-file.exe")));
        assert!(!may_exist(Path::new("")));
    }

    // Writes a real shortcut so that Windows itself can be asked for the name:
    // YTW_LNK=<path> YTW_EXE=<path> cargo test write_real_shortcut -- --ignored
    #[test]
    #[ignore]
    fn write_real_shortcut() {
        let var = |k| PathBuf::from(std::env::var(k).unwrap());
        unsafe {
            let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
            println!("written: {}", register(&var("YTW_LNK"), &var("YTW_EXE")).unwrap());
        }
    }

    #[test]
    fn shortcut_is_created_completed_and_repaired() {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
            let dir = std::env::temp_dir().join(format!("ytw şortcut {}", std::process::id()));
            std::fs::create_dir_all(&dir).unwrap();
            let (lnk, a, b) = (dir.join("t.lnk"), dir.join("a.exe"), dir.join("b.exe"));
            std::fs::write(&a, "").unwrap();
            std::fs::write(&b, "").unwrap();

            assert!(register(&lnk, &a).unwrap());
            assert_eq!(read(&lnk), (a.clone(), APP_ID.to_string()));
            // Works already: another copy of the app must not take it over
            assert!(!register(&lnk, &b).unwrap());

            // Made by the user, without our id: only the id is added
            let link: IShellLinkW =
                CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).unwrap();
            link.SetPath(&HSTRING::from(a.as_os_str())).unwrap();
            let file: IPersistFile = link.cast().unwrap();
            file.Save(&HSTRING::from(lnk.as_os_str()), true).unwrap();
            assert_ne!(read(&lnk).1, APP_ID);
            assert!(register(&lnk, &b).unwrap());
            assert_eq!(read(&lnk), (a.clone(), APP_ID.to_string()));

            // The program was moved: point to the running copy
            std::fs::remove_file(&a).unwrap();
            assert!(register(&lnk, &b).unwrap());
            assert_eq!(read(&lnk), (b, APP_ID.to_string()));

            std::fs::write(&lnk, "damaged").unwrap();
            assert!(register(&lnk, &dir.join("b.exe")).unwrap());
            assert_eq!(read(&lnk).1, APP_ID);
            std::fs::remove_dir_all(&dir).unwrap();
        }
    }

    #[test]
    fn desktop_link_is_renamed_only_when_it_starts_this_program() {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
            let dir = std::env::temp_dir().join(format!("ytw masaüstü {}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            let (old, new) = (dir.join(LEGACY_SHORTCUT_NAME), dir.join(SHORTCUT_NAME));
            let (exe, other) = (dir.join("app.exe"), dir.join("other.exe"));
            std::fs::write(&exe, "").unwrap();
            std::fs::write(&other, "").unwrap();
            let make = |lnk: &Path, target: &Path| {
                let link: IShellLinkW =
                    CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).unwrap();
                link.SetPath(&HSTRING::from(target.as_os_str())).unwrap();
                let file: IPersistFile = link.cast().unwrap();
                file.Save(&HSTRING::from(lnk.as_os_str()), true).unwrap();
            };

            make(&old, &other);
            rename_desktop_link(&dir, &exe);
            assert!(old.exists() && !new.exists());

            make(&old, &exe);
            rename_desktop_link(&dir, &exe);
            assert!(!old.exists() && new.exists());
            assert_eq!(read(&new).0, exe);

            // Both names there: nothing is overwritten or removed
            make(&old, &exe);
            rename_desktop_link(&dir, &exe);
            assert!(old.exists() && new.exists());
            std::fs::remove_dir_all(&dir).unwrap();
        }
    }

    #[test]
    fn legacy_shortcut_migrates_only_when_it_carries_our_app_id() {
        unsafe {
            let _ = CoInitializeEx(None, COINIT_APARTMENTTHREADED);
            let dir = std::env::temp_dir().join(format!("ytw-legacy-{}", std::process::id()));
            let _ = std::fs::remove_dir_all(&dir);
            std::fs::create_dir_all(&dir).unwrap();
            let old = dir.join(LEGACY_SHORTCUT_NAME);
            let new = dir.join(SHORTCUT_NAME);
            let exe = dir.join("app.exe");
            std::fs::write(&exe, "").unwrap();

            // Case 1: old shortcut carries our APP_ID, new does not exist -> rename
            assert!(register(&old, &exe).unwrap());
            assert!(old.exists() && !new.exists());
            register_in_dir(&dir, &exe).unwrap();
            assert!(!old.exists() && new.exists());
            assert_eq!(read(&new), (exe.clone(), APP_ID.to_string()));

            // Case 2: both exist and old carries our APP_ID -> delete old, keep new
            assert!(register(&old, &exe).unwrap());
            let new_bytes = std::fs::read(&new).unwrap();
            register_in_dir(&dir, &exe).unwrap();
            assert!(!old.exists() && new.exists());
            assert_eq!(std::fs::read(&new).unwrap(), new_bytes);

            // Case 3: old shortcut has a different APP_ID -> leave it alone
            let _ = std::fs::remove_file(&new);
            let link: IShellLinkW =
                CoCreateInstance(&ShellLink, None, CLSCTX_INPROC_SERVER).unwrap();
            link.SetPath(&HSTRING::from(exe.as_os_str())).unwrap();
            let store: IPropertyStore = link.cast().unwrap();
            store
                .SetValue(&PKEY_AppUserModel_ID, &PROPVARIANT::from("Other.App"))
                .unwrap();
            store.Commit().unwrap();
            let file: IPersistFile = link.cast().unwrap();
            file.Save(&HSTRING::from(old.as_os_str()), true).unwrap();
            register_in_dir(&dir, &exe).unwrap();
            assert!(old.exists() && new.exists());
            assert_eq!(read(&old).1, "Other.App");
            assert_eq!(read(&new).1, APP_ID);

            std::fs::remove_dir_all(&dir).unwrap();
        }
    }
}