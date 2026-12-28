//! Discord Rich Presence over the local named pipe.
//!
//! All pipe I/O happens on a worker thread, so a slow or frozen Discord can
//! never block the application window.

use crate::json::json_escape_str;
use crate::MediaMessage;
use std::fs::{File, OpenOptions};
use std::io::{Read, Write};
use std::os::windows::io::AsRawHandle;
use std::sync::mpsc::{channel, Receiver, RecvTimeoutError, Sender};
use std::time::{Duration, Instant, SystemTime, UNIX_EPOCH};

const CLIENT_ID: &str = "1583591693150593046";
/// Discord allows 5 activity updates per 20 seconds.
const MIN_UPDATE_GAP: Duration = Duration::from_secs(4);
const RECONNECT_GAP: Duration = Duration::from_secs(15);
const REPLY_TIMEOUT: Duration = Duration::from_secs(2);

#[derive(Clone, Debug, PartialEq)]
struct Activity {
    title: String,
    artist: String,
    album: String,
    art: String,
    start: u64,
    duration: u64,
}

impl Activity {
    /// Same track at the same position (allowing for whole-second rounding).
    fn same_as(&self, other: &Self) -> bool {
        self.title == other.title
            && self.artist == other.artist
            && self.album == other.album
            && self.art == other.art
            && self.duration == other.duration
            && self.start.abs_diff(other.start) <= 3
    }
}

enum Command {
    Enable(bool),
    Show(Option<Activity>),
}

pub struct DiscordRpc {
    tx: Sender<Command>,
}

impl DiscordRpc {
    pub fn new() -> Self {
        let (tx, rx) = channel();
        std::thread::spawn(move || run(rx));
        Self { tx }
    }

    pub fn configure(&self, enabled: bool) {
        let _ = self.tx.send(Command::Enable(enabled));
    }

    pub fn update(&self, msg: &MediaMessage) {
        let activity = (msg.is_playing && !msg.title.is_empty()).then(|| Activity {
            title: msg.title.clone(),
            artist: msg.artist.clone(),
            album: msg.album.clone(),
            art: msg.thumbnail.clone(),
            start: unix_now().saturating_sub(msg.current_time),
            duration: msg.duration,
        });
        let _ = self.tx.send(Command::Show(activity));
    }
}

fn unix_now() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_secs())
        .unwrap_or(0)
}

fn run(rx: Receiver<Command>) {
    let mut enabled = false;
    let mut wanted: Option<Activity> = None;
    let mut shown: Option<Activity> = None;
    let mut pipe: Option<File> = None;
    let mut last_send: Option<Instant> = None;
    let mut last_connect: Option<Instant> = None;

    loop {
        let mut next = match rx.recv_timeout(Duration::from_secs(1)) {
            Ok(cmd) => Some(cmd),
            Err(RecvTimeoutError::Timeout) => None,
            Err(RecvTimeoutError::Disconnected) => return,
        };
        while let Some(cmd) = next {
            match cmd {
                Command::Enable(on) => enabled = on,
                Command::Show(activity) => wanted = activity,
            }
            next = rx.try_recv().ok();
        }

        if !enabled {
            // Discord removes the activity when the pipe closes
            pipe = None;
            shown = None;
            last_connect = None;
            continue;
        }

        let unchanged = match (&wanted, &shown) {
            (Some(a), Some(b)) => a.same_as(b),
            (None, None) => true,
            _ => false,
        };
        if unchanged || last_send.is_some_and(|t| t.elapsed() < MIN_UPDATE_GAP) {
            continue;
        }

        if pipe.is_none() {
            if last_connect.is_some_and(|t| t.elapsed() < RECONNECT_GAP) {
                continue;
            }
            last_connect = Some(Instant::now());
            pipe = connect();
        }
        let Some(f) = pipe.as_mut() else { continue };

        last_send = Some(Instant::now());
        let payload = activity_payload(wanted.as_ref());
        if write_frame(f, 1, &payload).and_then(|_| read_reply_from_pipe(f)).is_ok() {
            shown = wanted.clone();
        } else {
            pipe = None;
            shown = None;
        }
    }
}

fn connect() -> Option<File> {
    let hello = format!("{{\"v\":1,\"client_id\":\"{}\"}}", CLIENT_ID);
    (0..10).find_map(|i| {
        let path = format!("\\\\.\\pipe\\discord-ipc-{}", i);
        let mut f = OpenOptions::new().read(true).write(true).open(path).ok()?;
        write_frame(&mut f, 0, &hello).ok()?;
        read_reply_from_pipe(&mut f).ok()?;
        Some(f)
    })
}

fn write_frame(f: &mut File, op: u32, payload: &str) -> std::io::Result<()> {
    let mut buf = Vec::with_capacity(8 + payload.len());
    buf.extend_from_slice(&op.to_le_bytes());
    buf.extend_from_slice(&(payload.len() as u32).to_le_bytes());
    buf.extend_from_slice(payload.as_bytes());
    f.write_all(&buf)
}

fn wait_for_pipe_bytes(f: &File, needed: usize, timeout: Duration) -> std::io::Result<()> {
    #[link(name = "kernel32")]
    extern "system" {
        fn PeekNamedPipe(
            h_named_pipe: *mut std::ffi::c_void,
            lp_buffer: *mut std::ffi::c_void,
            n_buffer_size: u32,
            lp_bytes_read: *mut u32,
            lp_total_bytes_avail: *mut u32,
            lp_bytes_left_this_message: *mut u32,
        ) -> i32;
    }
    let deadline = Instant::now() + timeout;
    let handle = f.as_raw_handle();
    loop {
        let mut avail: u32 = 0;
        let ok = unsafe {
            PeekNamedPipe(
                handle,
                std::ptr::null_mut(),
                0,
                std::ptr::null_mut(),
                &mut avail,
                std::ptr::null_mut(),
            )
        };
        if ok == 0 {
            return Err(std::io::Error::last_os_error());
        }
        if avail as usize >= needed {
            return Ok(());
        }
        if Instant::now() >= deadline {
            return Err(std::io::ErrorKind::TimedOut.into());
        }
        std::thread::sleep(Duration::from_millis(25));
    }
}

/// Reads one reply with a bounded wait so a frozen Discord cannot stall the worker.
fn read_reply_from_pipe(f: &mut File) -> std::io::Result<()> {
    const OP_CLOSE: u32 = 2;
    wait_for_pipe_bytes(f, 8, REPLY_TIMEOUT)?;
    let mut hdr = [0u8; 8];
    f.read_exact(&mut hdr)?;
    if u32::from_le_bytes([hdr[0], hdr[1], hdr[2], hdr[3]]) == OP_CLOSE {
        return Err(std::io::ErrorKind::ConnectionAborted.into());
    }
    let len = u32::from_le_bytes([hdr[4], hdr[5], hdr[6], hdr[7]]);
    if len > 1024 * 1024 {
        return Err(std::io::ErrorKind::InvalidData.into());
    }
    if len > 0 {
        wait_for_pipe_bytes(f, len as usize, REPLY_TIMEOUT)?;
        f.read_exact(&mut vec![0u8; len as usize])?;
    }
    Ok(())
}

/// Reads one reply. Discord answers with opcode 2 (CLOSE) when it drops us,
/// e.g. while it is shutting down; that must trigger a reconnect.
#[cfg(test)]
fn read_reply(f: &mut impl Read) -> std::io::Result<()> {
    const OP_CLOSE: u32 = 2;
    let mut hdr = [0u8; 8];
    f.read_exact(&mut hdr)?;
    if u32::from_le_bytes([hdr[0], hdr[1], hdr[2], hdr[3]]) == OP_CLOSE {
        return Err(std::io::ErrorKind::ConnectionAborted.into());
    }
    let len = u32::from_le_bytes([hdr[4], hdr[5], hdr[6], hdr[7]]);
    if len > 1024 * 1024 {
        return Err(std::io::ErrorKind::InvalidData.into());
    }
    f.read_exact(&mut vec![0u8; len as usize])
}

/// Discord rejects text fields shorter than 2 or longer than 128 characters.
fn discord_text(text: &str, fallback: &str) -> String {
    let text = text.trim();
    let mut out: String = if text.is_empty() { fallback } else { text }
        .chars()
        .take(128)
        .collect();
    while out.chars().count() < 2 {
        out.push('\u{200b}');
    }
    json_escape_str(&out)
}

fn activity_payload(activity: Option<&Activity>) -> String {
    let body = match activity {
        None => "null".to_string(),
        Some(a) => {
            let end = if a.duration > 0 {
                format!(",\"end\":{}", a.start + a.duration)
            } else {
                String::new()
            };
            let assets = if a.art.starts_with("https://") && a.art.len() <= 256 {
                format!(
                    ",\"assets\":{{\"large_image\":{},\"large_text\":{}}}",
                    json_escape_str(&a.art),
                    discord_text(&a.album, "Wavella")
                )
            } else {
                String::new()
            };
            format!(
                "{{\"type\":2,\"details\":{},\"state\":{},\"timestamps\":{{\"start\":{}{}}}{}}}",
                discord_text(&a.title, "Wavella"),
                discord_text(&a.artist, "Wavella"),
                a.start,
                end,
                assets
            )
        }
    };
    format!(
        "{{\"cmd\":\"SET_ACTIVITY\",\"args\":{{\"pid\":{},\"activity\":{}}},\"nonce\":\"ytm-{}\"}}",
        std::process::id(),
        body,
        unix_now()
    )
}

#[cfg(test)]
mod tests {
    use super::*;

    fn sample() -> Activity {
        Activity {
            title: "X".into(),
            artist: "a".repeat(300),
            album: String::new(),
            art: "https://lh3.googleusercontent.com/abc".into(),
            start: 1000,
            duration: 200,
        }
    }

    #[test]
    fn text_is_kept_within_discord_limits() {
        assert_eq!(discord_text("X", "").chars().count(), 4); // 2 chars + quotes
        assert_eq!(discord_text(&"a".repeat(300), "").len(), 130);
    }

    #[test]
    fn close_frame_is_an_error() {
        let frame = |op: u8| [op, 0, 0, 0, 2, 0, 0, 0, b'{', b'}'];
        assert!(read_reply(&mut &frame(1)[..]).is_ok());
        assert!(read_reply(&mut &frame(2)[..]).is_err());
        assert!(read_reply(&mut &frame(1)[..5]).is_err());
    }

    #[test]
    fn payload_has_progress_and_artwork() {
        let p = activity_payload(Some(&sample()));
        assert!(p.contains("\"timestamps\":{\"start\":1000,\"end\":1200}"));
        assert!(p.contains("\"large_image\":\"https://lh3.googleusercontent.com/abc\""));
        assert_eq!(p.matches('{').count(), p.matches('}').count());
        assert!(activity_payload(None).contains("\"activity\":null"));
    }

    #[test]
    fn seek_counts_as_change_but_rounding_does_not() {
        let a = sample();
        let mut b = a.clone();
        b.start += 1;
        assert!(a.same_as(&b));
        b.start += 30;
        assert!(!a.same_as(&b));
    }
}
