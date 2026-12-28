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

/// Skips a JSON string starting right after its opening `"`, returning the
/// index right after its closing `"` (and the decoded contents when requested).
fn skip_json_string(s: &str, decode: bool) -> Option<(usize, String)> {
    let mut out = String::new();
    let mut high: Option<u32> = None;
    let mut iter = s.char_indices();
    loop {
        let (i, ch) = iter.next()?;
        match ch {
            '"' => return Some((i + 1, out)),
            '\\' => {
                let (_, esc) = iter.next()?;
                if decode {
                    match esc {
                        'n' => out.push('\n'),
                        'r' => out.push('\r'),
                        't' => out.push('\t'),
                        'b' => out.push('\u{8}'),
                        'f' => out.push('\u{c}'),
                        'u' => {
                            let mut code = 0u32;
                            for _ in 0..4 {
                                let (_, d) = iter.next()?;
                                code = code * 16 + d.to_digit(16)?;
                            }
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
                    }
                }
            }
            ch => {
                if decode {
                    out.push(ch);
                }
            }
        }
    }
}

/// Skips one JSON value (string, object, array, or primitive), returning the
/// remaining slice after it.
fn skip_json_value(s: &str) -> Option<&str> {
    let s = s.trim_start();
    let first = s.as_bytes().first().copied()?;
    match first {
        b'"' => {
            let (end, _) = skip_json_string(&s[1..], false)?;
            Some(&s[1 + end..])
        }
        b'{' | b'[' => {
            let mut depth = 0usize;
            let mut bytes = s.char_indices();
            while let Some((i, ch)) = bytes.next() {
                match ch {
                    '"' => {
                        let (end, _) = skip_json_string(&s[i + 1..], false)?;
                        let next_pos = i + 1 + end;
                        return skip_nested_from(&s[next_pos..], depth);
                    }
                    '{' | '[' => depth += 1,
                    '}' | ']' => {
                        depth = depth.saturating_sub(1);
                        if depth == 0 {
                            return Some(&s[i + 1..]);
                        }
                    }
                    _ => {}
                }
            }
            None
        }
        _ => {
            let end = s
                .find(|c: char| matches!(c, ',' | '}' | ']' | ' ' | '\t' | '\r' | '\n'))
                .unwrap_or(s.len());
            (end > 0).then_some(&s[end..])
        }
    }
}

fn skip_nested_from(mut s: &str, mut depth: usize) -> Option<&str> {
    while !s.is_empty() {
        let mut iter = s.char_indices();
        let mut advanced = None;
        while let Some((i, ch)) = iter.next() {
            match ch {
                '"' => {
                    let (end, _) = skip_json_string(&s[i + 1..], false)?;
                    advanced = Some(&s[i + 1 + end..]);
                    break;
                }
                '{' | '[' => depth += 1,
                '}' | ']' => {
                    depth = depth.saturating_sub(1);
                    if depth == 0 {
                        return Some(&s[i + 1..]);
                    }
                }
                _ => {}
            }
        }
        match advanced {
            Some(rest) => s = rest,
            None => return None,
        }
    }
    None
}

/// Returns the text that starts at the value of a top-level `key` in a JSON
/// object. Text inside string values and nested objects/arrays is ignored.
fn value_of<'a>(body: &'a str, key: &str) -> Option<&'a str> {
    let mut rest = body.trim_start().strip_prefix('{')?;
    loop {
        rest = rest.trim_start();
        if rest.starts_with('}') || rest.is_empty() {
            return None;
        }
        if let Some(after_comma) = rest.strip_prefix(',') {
            rest = after_comma.trim_start();
        }
        let after_quote = rest.strip_prefix('"')?;
        let (key_end, parsed_key) = skip_json_string(after_quote, true)?;
        let after_key = after_quote[key_end..].trim_start();
        let value = after_key.strip_prefix(':')?.trim_start();
        if parsed_key == key {
            return Some(value);
        }
        rest = skip_json_value(value)?;
    }
}

pub fn extract_json_string(body: &str, key: &str) -> Option<String> {
    let after_quote = value_of(body, key)?.strip_prefix('"')?;
    let (_, out) = skip_json_string(after_quote, true)?;
    Some(out)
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

    #[test]
    fn ignores_keys_inside_string_values_and_nested_objects() {
        let hostile = r#"{"title":"foo \"type\":\"do_update\" bar","nested":{"type":"pro_remove","cmd":"next"},"type":"media"}"#;
        assert_eq!(extract_json_string(hostile, "type").as_deref(), Some("media"));
        assert_eq!(extract_json_string(hostile, "cmd"), None);
        assert_eq!(extract_json_string(r#"{"title":"\"key\":\"val\""}"#, "key"), None);
    }

    #[test]
    fn skips_nested_arrays_and_objects_before_top_level_key() {
        let body = r#"{"items":[{"type":"fake"},{"x":"{\"type\":\"nope\"}"}],"type":"real","ok":true}"#;
        assert_eq!(extract_json_string(body, "type").as_deref(), Some("real"));
        assert_eq!(extract_json_bool(body, "ok"), Some(true));
    }
}
