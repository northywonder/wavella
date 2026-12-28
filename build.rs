fn main() {
    #[cfg(windows)]
    {
        let mut res = winres::WindowsResource::new();
        res.set_icon("assets/icon.ico");
        res.set("FileDescription", "Wavella");
        res.set("ProductName", "Wavella");
        res.set("InternalName", "Wavella");
        res.set("OriginalFilename", "ytm-desktop.exe");
        res.compile().expect("Failed to compile Windows resources");
    }
}
