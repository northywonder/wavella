//! Tiny dependency-free helpers for the flat JSON objects exchanged with the
//! web page, Supabase and the GitHub API.

pub fn json_escape_str(input: &str) -> String {
    let mut out = String::with_capacity(input.len() + 2);
    out.push('"');
    for ch in input.chars() {
        match ch {
            '"' => out.push_str("\\\""),
            '\\' => out.push_str("\\\\"),
            '\n' => out.push_str("\\n"),
            '\r' => out.push_str("\\r"),
            '\t' => out.push_str("\\t"),
            c if (c as u32) < 0x20 => out.push_str(&format!("\\u{:04x}", c as u32)),
            c => out.push(c),
        }
    }
    out.push('"');
    out
}

/// Returns the text that starts at the value of `key`. Whitespace around the
/// colon is allowed, and a string *value* equal to the key name is skipped.
fn value_of<'a>(body: &'a str, key: &str) -> Option<&'a str> {
    let needle = format!("\"{}\"", key);
    let mut rest = body;
    while let Some(idx) = rest.find(&needle) {
        rest = &rest[idx + needle.len()..];
        if let Some(value) = rest.trim_start().strip_prefix(':') {
            return Some(value.trim_start());
        }
    }
    None
}

fn read_hex4(chars: &mut std::str::Chars) -> Option<u32> {
    let mut code = 0;
    for _ in 0..4 {
        code = code * 16 + chars.next()?.to_digit(16)?;
    }
    Some(code)
}

pub fn extract_json_string(body: &str, key: &str) -> Option<String> {
    let mut chars = value_of(body, key)?.strip_prefix('"')?.chars();
    let mut out = String::new();
    let mut high: Option<u32> = None;
    loop {
        match chars.next()? {
            '"' => return Some(out),
            '\\' => match chars.next()? {
                'n' => out.push('\n'),
                'r' => out.push('\r'),
                't' => out.push('\t'),
                'b' => out.push('\u{8}'),
                'f' => out.push('\u{c}'),
                'u' => {
                    let code = read_hex4(&mut chars)?;
                    match (high.take(), code) {
                        (_, 0xD800..=0xDBFF) => high = Some(code),
                        (Some(h), 0xDC00..=0xDFFF) => {
                            let full = 0x10000 + ((h - 0xD800) << 10) + (code - 0xDC00);
                            out.extend(char::from_u32(full));
                        }
                        _ => out.extend(char::from_u32(code)),
                    }
                }
                other => out.push(other),
            },
            ch => out.push(ch),
        }
    }
}

pub fn extract_json_bool(body: &str, key: &str) -> Option<bool> {
    let value = value_of(body, key)?;
    if value.starts_with("true") {
        Some(true)
    } else if value.starts_with("false") {
        Some(false)
    } else {
        None
    }
}

pub fn extract_json_number(body: &str, key: &str) -> Option<f64> {
    let value = value_of(body, key)?;
    let end = value
        .find(|c: char| !matches!(c, '0'..='9' | '.' | '-' | '+' | 'e' | 'E'))
        .unwrap_or(value.len());
    value[..end].parse::<f64>().ok()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn accepts_whitespace_after_colon() {
        // Postgres jsonb output, as returned by the Supabase RPCs
        let body = r#"{"ok": false, "error": "max_activations_reached"}"#;
        assert_eq!(extract_json_bool(body, "ok"), Some(false));
        assert_eq!(
            extract_json_string(body, "error").as_deref(),
            Some("max_activations_reached")
        );
    }

    #[test]
    fn value_equal_to_key_is_not_mistaken_for_the_key() {
        let body = r#"{"title":"artist","artist":"Tarkan"}"#;
        assert_eq!(extract_json_string(body, "artist").as_deref(), Some("Tarkan"));
    }

    #[test]
    fn unicode_and_escapes_round_trip() {
        let text = "Şımarık \"live\" \\ 🎵\n\u{1}";
        let body = format!("{{\"title\":{}}}", json_escape_str(text));
        assert_eq!(extract_json_string(&body, "title").as_deref(), Some(text));
        assert_eq!(
            extract_json_string(r#"{"a":"\ud83c\udfb5"}"#, "a").as_deref(),
            Some("🎵")
        );
    }

    #[test]
    fn malformed_input_never_panics() {
        for body in [r#"{"a":"\u12ş"}"#, r#"{"a":"\"#, r#"{"a":"#, r#"{"a""#, r#"{"a":"x"#] {
            assert_eq!(extract_json_string(body, "a"), None);
        }
    }

    #[test]
    fn numbers() {
        assert_eq!(extract_json_number(r#"{"ratio":0.25,"x":1}"#, "ratio"), Some(0.25));
        assert_eq!(extract_json_number(r#"{"ratio":1e-3}"#, "ratio"), Some(0.001));
    }
}
