//! Windows takes the name and icon on its media card from the Start menu shortcut that
//! carries our app id; without one the card says "Unknown app".

use std::{
    ffi::OsString,
    os::windows::ffi::OsStringExt,
    path::{Path, PathBuf},
};
use windows::{
    core::{Interface, Result, HSTRING, PROPVARIANT},
    Win32::{
        Storage::EnhancedStorage::PKEY_AppUserModel_ID,
        System::Com::{
            CoCreateInstance, CoInitializeEx, CoTaskMemFree, CoUninitialize, IPersistFile,
            CLSCTX_INPROC_SERVER, COINIT_APARTMENTTHREADED, STGM_READ, STGM_READWRITE,
        },
        UI::Shell::{
            FOLDERID_Programs, IShellLinkW, PropertiesSystem::IPropertyStore,
            SHGetKnownFolderPath, ShellLink, KNOWN_FOLDER_FLAG,
        },
    },
};

pub const APP_ID: &str = "YTMusic.Desktop";

pub fn spawn_registration() {
    let _ = std::thread::Builder::new().spawn(|| unsafe {
        if CoInitializeEx(None, COINIT_APARTMENTTHREADED).is_err() {
            return;
        }
        if let (Some(dir), Ok(exe)) = (programs_dir(), std::env::current_exe()) {
            let _ = register(&dir.join("YT Wave Music.lnk"), &exe);
        }
        CoUninitialize();
    });
}

unsafe fn programs_dir() -> Option<PathBuf> {
    let raw = SHGetKnownFolderPath(&FOLDERID_Programs, KNOWN_FOLDER_FLAG(0), None).ok()?;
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
}