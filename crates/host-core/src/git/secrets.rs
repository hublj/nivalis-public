//! Pre-commit secret gate for the native git surfaces.
//!
//! The shapes here mirror Reasonix's `internal/base/secrets` package so the
//! same input is judged the same way on both sides. Matching is hand-rolled:
//! host-core does not need a regex dependency for a fixed set of token shapes,
//! and a linear scan also keeps the gate cheap on large staged files.

const REDACTED: &str = "[redacted]";
const STARS: &str = "****";
const ENDPOINT_REDACTED: &str = "<redacted>";

// ---- byte-level primitives -------------------------------------------------

fn ascii_space(b: u8) -> bool {
    matches!(b, b' ' | b'\t' | b'\n' | b'\r' | 0x0c)
}

fn credential_key_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || matches!(b, b'_' | b'-' | b'.')
}

fn word_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

// Go's `\b` is an ASCII word boundary; treating a UTF-8 continuation byte as
// non-word is exactly what the Go regexp does on the same input. Both ends of
// the span need their own check: a token at end-of-text has no following byte
// and still ends on a boundary. Passing `end == start` checks only the start.
fn at_word_boundary(bytes: &[u8], start: usize, end: usize) -> bool {
    let before_start = start > 0 && word_byte(bytes[start - 1]);
    let at_start = start < bytes.len() && word_byte(bytes[start]);
    let before_end = end > 0 && word_byte(bytes[end - 1]);
    let after_end = end < bytes.len() && word_byte(bytes[end]);
    before_start != at_start && before_end != after_end
}

fn ascii_eq(a: &[u8], b: &[u8]) -> bool {
    a.eq_ignore_ascii_case(b)
}

fn run_len(bytes: &[u8], at: usize, allowed: fn(u8) -> bool) -> usize {
    let mut end = at;
    while end < bytes.len() && allowed(bytes[end]) {
        end += 1;
    }
    end - at
}

fn any_match(bytes: &[u8], find: fn(&[u8], usize) -> Option<(usize, usize)>) -> bool {
    let mut at = 0;
    while at < bytes.len() {
        if find(bytes, at).is_some() {
            return true;
        }
        at += 1;
    }
    false
}

fn substitute(
    s: &str,
    find: fn(&[u8], usize) -> Option<(usize, usize)>,
    mut replace: impl FnMut(&str) -> String,
) -> String {
    let bytes = s.as_bytes();
    let mut out = String::with_capacity(s.len());
    let mut last = 0;
    let mut at = 0;
    while at < bytes.len() {
        if let Some((start, end)) = find(bytes, at) {
            // A finder may reach back before the scan cursor; never rewind
            // past text already committed to the output.
            let start = start.max(last);
            out.push_str(&s[last..start]);
            out.push_str(&replace(&s[start..end]));
            last = end.max(start);
            at = last;
        } else {
            at += 1;
        }
    }
    if last == 0 {
        return s.to_string();
    }
    out.push_str(&s[last..]);
    out
}

fn floor_char_boundary(s: &str, mut at: usize) -> usize {
    while at > 0 && !s.is_char_boundary(at) {
        at -= 1;
    }
    at
}

// ---- file names ------------------------------------------------------------

/// Reports whether a base name marks a file as holding secrets, wherever it
/// sits. The directory is deliberately ignored: a commit gate sees names, not
/// the home-relative paths the read-side denylist reasons about.
pub fn sensitive_file_name(name: &str) -> bool {
    let lower = name.to_lowercase();
    match lower.as_str() {
        ".env" | ".git-credentials" | ".netrc" | "id_rsa" | "id_dsa" | "id_ecdsa"
        | "id_ed25519" => return true,
        _ => {}
    }
    if let Some(rest) = lower.strip_prefix(".env.") {
        // Templates are checked in on purpose; treating them as secrets would
        // block the very files users need as examples.
        return !matches!(rest, "example" | "sample" | "template");
    }
    [".pem", ".key", ".p12", ".pfx"]
        .iter()
        .any(|ext| lower.ends_with(ext))
}

// ---- credential key classification ----------------------------------------

fn query_unescape(raw: &str) -> Option<String> {
    let bytes = raw.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut at = 0;
    while at < bytes.len() {
        match bytes[at] {
            b'+' => {
                out.push(b' ');
                at += 1;
            }
            b'%' => {
                let hi = *bytes.get(at + 1)?;
                let lo = *bytes.get(at + 2)?;
                let hi = (hi as char).to_digit(16)? as u8;
                let lo = (lo as char).to_digit(16)? as u8;
                out.push(hi << 4 | lo);
                at += 3;
            }
            b => {
                out.push(b);
                at += 1;
            }
        }
    }
    String::from_utf8(out).ok()
}

fn credential_word(part: &[u8]) -> bool {
    const WORDS: &[&[u8]] = &[
        b"token", b"password", b"passwd", b"pwd", b"secret", b"key", b"auth",
        b"authorization", b"credential", b"credentials", b"signature", b"sig",
        b"session", b"cookie", b"bearer", b"jwt", b"apikey", b"access", b"private",
    ];
    WORDS.iter().any(|word| part.eq_ignore_ascii_case(word))
}

/// Mirrors Reasonix's `CredentialKey`: a name is sensitive when any folded
/// component looks like a credential word. NFKC folding is skipped because the
/// keys reaching the gate are ASCII env/config names; the percent-decode and
/// the `pwd`/`oldpwd` exceptions are kept, since dropping them would change the
/// verdict for real inputs.
fn credential_key(raw: &str) -> bool {
    let decoded;
    let key = if raw.as_bytes().iter().any(|&b| b == b'%' || b == b'+') {
        match query_unescape(raw) {
            Some(value) => {
                decoded = value;
                decoded.as_str()
            }
            // An unescapable name is treated as sensitive rather than giving
            // the caller a false sense of safety.
            None => return true,
        }
    } else {
        raw
    };
    let bytes = key.as_bytes();
    if bytes.len() > 256 {
        return true;
    }
    let mut folded = [0u8; 256];
    let mut len = 0;
    for (i, &b) in bytes.iter().enumerate() {
        if b.is_ascii_uppercase()
            && i > 0
            && (bytes[i - 1].is_ascii_lowercase()
                || bytes.get(i + 1).is_some_and(|next| next.is_ascii_lowercase()))
        {
            folded[len] = b' ';
            len += 1;
        }
        folded[len] = b.to_ascii_lowercase();
        len += 1;
    }
    let folded = &folded[..len];
    if folded == b"pwd" || folded == b"oldpwd" {
        return false;
    }
    folded
        .split(|b| !b.is_ascii_alphanumeric())
        .filter(|part| !part.is_empty())
        .any(credential_word)
}

fn authorization_key(key: &str) -> bool {
    let upper = key.to_ascii_uppercase();
    upper == "AUTHORIZATION"
        || upper.ends_with("-AUTHORIZATION")
        || upper.ends_with("_AUTHORIZATION")
        || upper.ends_with(".AUTHORIZATION")
}

fn authorization_scheme(s: &str) -> bool {
    [
        "bearer", "basic", "digest", "negotiate", "ntlm", "token", "bot", "apikey",
    ]
    .iter()
    .any(|scheme| s.eq_ignore_ascii_case(scheme))
}

// ---- masking ---------------------------------------------------------------

/// Keeps a short head/tail so a diagnostic stays correlate-able while the
/// middle of the credential disappears. Short values go whole: revealing four
/// characters of a eight-character password is nearly the whole secret.
fn mask(value: &str) -> String {
    let value = value.trim();
    let len = value.len();
    if len <= 12 {
        return REDACTED.to_string();
    }
    let head = if value.starts_with("sk-") || value.starts_with("rk-") {
        6
    } else {
        4
    };
    let mut head_end = head.min(len);
    while head_end < len && !value.is_char_boundary(head_end) {
        head_end += 1;
    }
    let mut tail_start = len - 4;
    while tail_start > head_end && !value.is_char_boundary(tail_start) {
        tail_start -= 1;
    }
    if tail_start <= head_end {
        return REDACTED.to_string();
    }
    format!(
        "{}{}{}",
        &value[..head_end],
        "*".repeat(tail_start - head_end),
        &value[tail_start..]
    )
}

// ---- `KEY=value` redaction -------------------------------------------------

/// Builds the redacted text when `out` is present; otherwise only reports
/// whether any value would change. The no-alloc path is what `contains_secret`
/// uses on every staged line.
fn redact_key_values(s: &str, out: Option<&mut String>) -> bool {
    let bytes = s.as_bytes();
    let mut buffer = out.as_ref().map(|_| String::with_capacity(s.len()));
    let mut last = 0;
    let mut changed = false;
    let mut sep = 0;
    while sep < bytes.len() {
        if bytes[sep] != b':' && bytes[sep] != b'=' {
            sep += 1;
            continue;
        }
        let mut key_end = sep;
        while key_end > 0 && ascii_space(bytes[key_end - 1]) {
            key_end -= 1;
        }
        if key_end > 0 && matches!(bytes[key_end - 1], b'\'' | b'"') {
            key_end -= 1;
        }
        let mut key_start = key_end;
        while key_start > 0 && credential_key_byte(bytes[key_start - 1]) {
            key_start -= 1;
        }
        let key = &s[key_start..key_end];
        if key.eq_ignore_ascii_case("cookie") || key.eq_ignore_ascii_case("set-cookie") {
            sep += 1;
            continue;
        }
        if !credential_key(key) {
            sep += 1;
            continue;
        }

        let mut value_start = sep + 1;
        while value_start < bytes.len() && ascii_space(bytes[value_start]) {
            value_start += 1;
        }
        if value_start < bytes.len() && matches!(bytes[value_start], b'\'' | b'"') {
            value_start += 1;
        }
        let scheme_start = value_start;
        while value_start < bytes.len() && credential_key_byte(bytes[value_start]) {
            value_start += 1;
        }
        // `Authorization: Bearer x` and friends: skip the scheme so the
        // credential itself is masked, not the word "Bearer".
        if value_start < bytes.len()
            && ascii_space(bytes[value_start])
            && authorization_scheme(&s[scheme_start..value_start])
        {
            while value_start < bytes.len() && ascii_space(bytes[value_start]) {
                value_start += 1;
            }
            if value_start < bytes.len() && matches!(bytes[value_start], b'\'' | b'"') {
                value_start += 1;
            }
        } else {
            value_start = scheme_start;
        }

        let mut value_end = value_start;
        while value_end < bytes.len()
            && !ascii_space(bytes[value_end])
            && !matches!(bytes[value_end], b'\'' | b'"' | b',' | b';')
        {
            value_end += 1;
        }
        if value_end == value_start {
            sep += 1;
            continue;
        }
        let value_end = floor_char_boundary(s, value_end);
        if value_end == value_start {
            sep += 1;
            continue;
        }
        let value = &s[value_start..value_end];
        // Already-masked values must survive a second pass unchanged; the
        // transcript path re-redacts saved text on every load.
        if value != REDACTED && !value.contains("**") {
            if let Some(ref mut buf) = buffer {
                buf.push_str(&s[last..value_start]);
                if authorization_key(key) {
                    buf.push_str(REDACTED);
                } else {
                    buf.push_str(&mask(value));
                }
            }
            changed = true;
            last = value_end;
        }
        sep = value_end.max(sep + 1);
    }
    if let Some(out) = out {
        if changed {
            let mut buf = buffer.expect("buffer allocated with out");
            buf.push_str(&s[floor_char_boundary(s, last)..]);
            *out = buf;
        } else {
            out.clear();
            out.push_str(s);
        }
    }
    changed
}

// ---- URL user info ---------------------------------------------------------

fn scheme_end(bytes: &[u8], at: usize) -> Option<usize> {
    if at >= bytes.len() || !bytes[at].is_ascii_alphabetic() || !at_word_boundary(bytes, at, at) {
        return None;
    }
    let mut p = at + 1;
    while p < bytes.len()
        && (bytes[p].is_ascii_alphanumeric() || matches!(bytes[p], b'+' | b'.' | b'-'))
    {
        p += 1;
    }
    if bytes.get(p..p + 3) == Some(b"://") {
        Some(p + 3)
    } else {
        None
    }
}

/// Returns only the userinfo span; the `@` is left in place so the replacement
/// keeps a parsable URL. Scanning to the last `@` stops an embedded `@` from
/// leaving a password suffix visible.
fn url_user_info(bytes: &[u8], at: usize) -> Option<(usize, usize)> {
    let start = scheme_end(bytes, at)?;
    let mut at_sign = None;
    let mut p = start;
    while p < bytes.len() && !ascii_space(bytes[p]) && bytes[p] != b'/' {
        if bytes[p] == b'@' {
            at_sign = Some(p);
        }
        p += 1;
    }
    let end = at_sign?;
    if end == start {
        return None;
    }
    Some((start, end))
}

fn url_user_info_would_change(bytes: &[u8]) -> bool {
    let mut at = 0;
    while at < bytes.len() {
        if let Some((start, end)) = url_user_info(bytes, at) {
            if &bytes[start..end] != REDACTED.as_bytes() {
                return true;
            }
        }
        at += 1;
    }
    false
}

fn redact_url_user_info(s: &str) -> String {
    substitute(s, url_user_info, |_| REDACTED.to_string())
}

// ---- cookie headers --------------------------------------------------------

fn cookie_region(bytes: &[u8], at: usize) -> Option<(usize, usize)> {
    let mut p = at;
    if bytes.get(p..p + 4).map_or(false, |s| ascii_eq(s, b"set-")) {
        p += 4;
    }
    let word = bytes.get(p..p + 6)?;
    if !ascii_eq(word, b"cookie") || (at > 0 && word_byte(bytes[at - 1])) {
        return None;
    }
    p += 6;
    while p < bytes.len() && ascii_space(bytes[p]) {
        p += 1;
    }
    if p >= bytes.len() || !matches!(bytes[p], b':' | b'=') {
        return None;
    }
    p += 1;
    while p < bytes.len() && ascii_space(bytes[p]) {
        p += 1;
    }
    let start = p;
    while p < bytes.len() && !matches!(bytes[p], b'\n' | b'\r') {
        p += 1;
    }
    if !bytes[start..p].contains(&b'=') {
        return None;
    }
    Some((start, p))
}

fn cookie_name_byte(b: u8) -> bool {
    !ascii_space(b) && !matches!(b, b'=' | b';')
}

fn cookie_value_byte(b: u8) -> bool {
    !ascii_space(b) && b != b';'
}

fn cookie_pairs(region: &str, out: Option<&mut String>) -> bool {
    let bytes = region.as_bytes();
    let mut buffer = out.as_ref().map(|_| String::with_capacity(region.len()));
    let mut last = 0;
    let mut changed = false;
    let mut at = 0;
    while at < bytes.len() {
        if bytes[at] == b'=' && at > last && cookie_name_byte(bytes[at - 1]) {
            let mut value_end = at + 1;
            while value_end < bytes.len() && cookie_value_byte(bytes[value_end]) {
                value_end += 1;
            }
            let value_end = floor_char_boundary(region, value_end);
            let value = &region[at + 1..value_end];
            if value != REDACTED && !value.contains("**") {
                if let Some(ref mut buf) = buffer {
                    buf.push_str(&region[last..at + 1]);
                    buf.push_str(REDACTED);
                }
                changed = true;
                last = value_end;
            }
            at = value_end.max(at + 1);
            continue;
        }
        at += 1;
    }
    if let Some(out) = out {
        if changed {
            let mut buf = buffer.expect("buffer allocated with out");
            buf.push_str(&region[last..]);
            *out = buf;
        } else {
            out.clear();
            out.push_str(region);
        }
    }
    changed
}

fn redact_cookies(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = String::with_capacity(s.len());
    let mut last = 0;
    let mut at = 0;
    while at < bytes.len() {
        if let Some((start, end)) = cookie_region(bytes, at) {
            let region = &s[start..end];
            let mut masked = String::new();
            if cookie_pairs(region, Some(&mut masked)) {
                out.push_str(&s[last..start]);
                out.push_str(&masked);
                last = end;
            }
            at = end;
        } else {
            at += 1;
        }
    }
    if last == 0 {
        return s.to_string();
    }
    out.push_str(&s[last..]);
    out
}

fn cookies_would_change(bytes: &[u8]) -> bool {
    // Cookie values are ASCII in practice; a lossy view is enough for the
    // boolean path and still classifies every pair the regexp would match.
    let text = String::from_utf8_lossy(bytes);
    let mut at = 0;
    while at < text.len() {
        if let Some((start, end)) = cookie_region(text.as_bytes(), at) {
            if cookie_pairs(&text[start..end], None) {
                return true;
            }
            at = end;
        } else {
            at += 1;
        }
    }
    false
}

// ---- token shapes ----------------------------------------------------------

fn token_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

fn slack_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'-'
}

fn bearer_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'~' | b'+' | b'/' | b'=' | b'-')
}

fn aws_byte(b: u8) -> bool {
    b.is_ascii_digit() || b.is_ascii_uppercase()
}

fn match_prefixed(
    bytes: &[u8],
    at: usize,
    prefixes: &[&[u8]],
    optional: Option<&[u8]>,
    allowed: fn(u8) -> bool,
    min_tail: usize,
) -> Option<(usize, usize)> {
    let mut pos = at;
    let prefix = prefixes
        .iter()
        .find(|prefix| bytes.get(pos..pos + prefix.len()) == Some(*prefix))?;
    pos += prefix.len();
    if let Some(extra) = optional {
        if bytes.get(pos..pos + extra.len()) == Some(extra) {
            pos += extra.len();
        }
    }
    let tail = run_len(bytes, pos, allowed);
    let end = pos + tail;
    if tail < min_tail || !at_word_boundary(bytes, at, end) {
        return None;
    }
    Some((at, end))
}

fn openai_key(bytes: &[u8], at: usize) -> Option<(usize, usize)> {
    match_prefixed(
        bytes,
        at,
        &[b"sk-".as_slice(), b"rk-".as_slice()],
        Some(b"proj-".as_slice()),
        token_byte,
        12,
    )
}

fn github_token(bytes: &[u8], at: usize) -> Option<(usize, usize)> {
    match_prefixed(
        bytes,
        at,
        &[
            b"ghp_".as_slice(),
            b"gho_".as_slice(),
            b"ghu_".as_slice(),
            b"ghs_".as_slice(),
            b"ghr_".as_slice(),
        ],
        None,
        token_byte,
        20,
    )
    .or_else(|| {
        match_prefixed(
            bytes,
            at,
            &[b"github_pat_".as_slice()],
            None,
            token_byte,
            20,
        )
    })
}

fn slack_token(bytes: &[u8], at: usize) -> Option<(usize, usize)> {
    match_prefixed(
        bytes,
        at,
        &[
            b"xoxb-".as_slice(),
            b"xoxa-".as_slice(),
            b"xoxp-".as_slice(),
            b"xoxr-".as_slice(),
            b"xoxs-".as_slice(),
        ],
        None,
        slack_byte,
        16,
    )
}

fn aws_access_key(bytes: &[u8], at: usize) -> Option<(usize, usize)> {
    match_prefixed(
        bytes,
        at,
        &[b"AKIA".as_slice(), b"ASIA".as_slice()],
        None,
        aws_byte,
        16,
    )
}

fn jwt(bytes: &[u8], at: usize) -> Option<(usize, usize)> {
    let head = bytes.get(at..at + 3)?;
    if head != b"eyJ" || !at_word_boundary(bytes, at, at) {
        return None;
    }
    let mut p = at + 3;
    for _ in 0..2 {
        p += run_len(bytes, p, token_byte);
        if bytes.get(p) != Some(&b'.') {
            return None;
        }
        p += 1;
    }
    p += run_len(bytes, p, token_byte);
    if p == at + 3 || !at_word_boundary(bytes, at, p) {
        return None;
    }
    Some((at, p))
}

fn bearer_token(bytes: &[u8], at: usize) -> Option<(usize, usize)> {
    if !at_word_boundary(bytes, at, at) || !ascii_eq(bytes.get(at..at + 6)?, b"bearer") {
        return None;
    }
    let mut p = at + 6;
    if p >= bytes.len() || !ascii_space(bytes[p]) {
        return None;
    }
    while p < bytes.len() && ascii_space(bytes[p]) {
        p += 1;
    }
    let tail = run_len(bytes, p, bearer_byte);
    if tail < 16 {
        return None;
    }
    Some((at, p + tail))
}

fn mask_known_shapes(s: &str) -> String {
    let mut out = substitute(s, openai_key, mask);
    out = substitute(&out, github_token, mask);
    out = substitute(&out, slack_token, mask);
    out = substitute(&out, aws_access_key, mask);
    substitute(&out, jwt, mask)
}

// ---- PEM private key blocks ------------------------------------------------

fn ascii_contains(a: &[u8], b: &[u8]) -> bool {
    if b.is_empty() || b.len() > a.len() {
        return false;
    }
    (0..=a.len() - b.len()).any(|at| ascii_eq(&a[at..at + b.len()], b))
}

fn pem_private_key(bytes: &[u8], at: usize) -> Option<(usize, usize)> {
    const BEGIN: &[u8] = b"-----BEGIN ";
    const END: &[u8] = b"-----END ";
    if bytes.get(at..at + BEGIN.len()) != Some(BEGIN) {
        return None;
    }
    let first_nl = bytes[at..].iter().position(|&b| b == b'\n')?;
    let header = &bytes[at..at + first_nl];
    if !header.ends_with(b"-----") || !ascii_contains(header, b"private key") {
        return None;
    }
    let mut p = at + first_nl + 1;
    while p + END.len() <= bytes.len() {
        if ascii_eq(&bytes[p..p + END.len()], END) {
            let end = bytes[p..]
                .iter()
                .position(|&b| b == b'\n')
                .map(|n| p + n + 1)
                .unwrap_or(bytes.len());
            return Some((at, end));
        }
        p += 1;
    }
    None
}

fn has_pem_private_key(bytes: &[u8]) -> bool {
    let mut at = 0;
    while at < bytes.len() {
        if pem_private_key(bytes, at).is_some() {
            return true;
        }
        at += 1;
    }
    false
}

/// Reasonix has no dedicated PEM rule, but its `credentialTokenPattern`
/// scrubs the base64 body of a private key in `RedactCredentials`. Doing it as
/// one block keeps the gate from accepting a pasted key whose payload happens
/// to be all lower case.
fn redact_pem_blocks(s: &str) -> String {
    let bytes = s.as_bytes();
    let mut out = String::with_capacity(s.len());
    let mut last = 0;
    let mut at = 0;
    while at < bytes.len() {
        if let Some((start, end)) = pem_private_key(bytes, at) {
            let block = &s[start..end];
            out.push_str(&s[last..start]);
            if let Some(nl) = block.find('\n') {
                out.push_str(&block[..nl + 1]);
            }
            out.push_str(ENDPOINT_REDACTED);
            out.push('\n');
            if let Some(pos) = block.find(END_CHUNK) {
                let line_start = block[..pos].rfind('\n').map(|n| n + 1).unwrap_or(0);
                out.push_str(&block[line_start..]);
            }
            last = end;
            at = end;
        } else {
            at += 1;
        }
    }
    if last == 0 {
        return s.to_string();
    }
    out.push_str(&s[last..]);
    out
}

const END_CHUNK: &str = "-----END ";

// ---- stderr scrubbing ------------------------------------------------------

fn context_keyword_end(bytes: &[u8], at: usize) -> Option<usize> {
    const WORDS: &[&[u8]] = &[
        b"api key", b"api_key", b"api-key", b"apikey", b"access key", b"access_key",
        b"access-key", b"accesskey", b"secret", b"token", b"authorization", b"bearer",
        b"credential",
    ];
    if !at_word_boundary(bytes, at, at) {
        return None;
    }
    let mut end = None;
    for word in WORDS {
        if bytes.get(at..at + word.len()).map_or(false, |s| ascii_eq(s, word)) {
            end = Some(at + word.len());
            break;
        }
    }
    let mut end = end?;
    // "secrets:" must still match, but "secretstuff" must not.
    if bytes.get(end) == Some(&b's') && !word_byte_at(bytes, end + 1) {
        end += 1;
    }
    if word_byte_at(bytes, end) {
        return None;
    }
    Some(end)
}

fn word_byte_at(bytes: &[u8], at: usize) -> bool {
    bytes.get(at).copied().is_some_and(word_byte)
}

fn context_value_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'~' | b'+' | b'/' | b'-')
}

fn context_value(bytes: &[u8], at: usize) -> Option<(usize, usize)> {
    let mut p = context_keyword_end(bytes, at)?;
    if matches!(bytes.get(p), Some(b'\'') | Some(b'"')) {
        p += 1;
    }
    while p < bytes.len() && ascii_space(bytes[p]) {
        p += 1;
    }
    if matches!(bytes.get(p), Some(b':') | Some(b'=')) {
        p += 1;
    }
    while p < bytes.len() && ascii_space(bytes[p]) {
        p += 1;
    }
    if matches!(bytes.get(p), Some(b'\'') | Some(b'"')) {
        p += 1;
    }
    let value = run_len(bytes, p, context_value_byte);
    if value < 12 {
        return None;
    }
    Some((p, p + value))
}

fn redact_context(s: &str) -> String {
    substitute(s, context_value, |_| STARS.to_string())
}

fn mask_edge_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || matches!(b, b'.' | b'_' | b'-')
}

fn masked_credential(bytes: &[u8], at: usize) -> Option<(usize, usize)> {
    if bytes.get(at..at + 2)? != b"**" {
        return None;
    }
    let mut start = at;
    while start > 0 && mask_edge_byte(bytes[start - 1]) {
        start -= 1;
    }
    let mut end = at + 2;
    while end < bytes.len() && bytes[end] == b'*' {
        end += 1;
    }
    while end < bytes.len() && mask_edge_byte(bytes[end]) {
        end += 1;
    }
    Some((start, end))
}

fn collapse_masked(s: &str) -> String {
    substitute(s, masked_credential, |_| STARS.to_string())
}

fn opaque_token(bytes: &[u8], at: usize) -> Option<(usize, usize)> {
    if !token_byte(bytes[at]) {
        return None;
    }
    let len = run_len(bytes, at, token_byte);
    if len < 16 {
        return None;
    }
    Some((at, at + len))
}

fn redact_opaque_tokens(s: &str) -> String {
    substitute(s, opaque_token, |token| {
        let lower = token.to_ascii_lowercase();
        let upper = token.to_ascii_uppercase();
        let mixed_case = lower != token && upper != token;
        if mixed_case || token.bytes().any(|b| b.is_ascii_digit()) {
            STARS.to_string()
        } else {
            token.to_string()
        }
    })
}

fn valid_scheme(scheme: &[u8]) -> bool {
    !scheme.is_empty()
        && scheme[0].is_ascii_alphabetic()
        && scheme
            .iter()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'+' | b'.' | b'-'))
}

fn project_query(query: &mut String, changed: &mut bool) {
    let pairs: Vec<String> = query
        .split('&')
        .map(|pair| match pair.split_once('=') {
            Some((key, value)) if !value.is_empty() && credential_key(key) => {
                format!("{key}={ENDPOINT_REDACTED}")
            }
            _ => pair.to_string(),
        })
        .collect();
    let projected = pairs.join("&");
    if &projected != query {
        *changed = true;
        *query = projected;
    }
}

/// Drops userinfo and credential-bearing path/query/fragment parts from an
/// endpoint. Only the parts that actually change are rewritten so an ordinary
/// URL in an error message stays byte-identical.
fn project_endpoint(raw: &str) -> String {
    let trimmed = raw.trim();
    if trimmed.is_empty() || trimmed == ENDPOINT_REDACTED {
        return raw.to_string();
    }
    let Some(split) = trimmed.find("://") else {
        return ENDPOINT_REDACTED.to_string();
    };
    let scheme = &trimmed[..split];
    if !valid_scheme(scheme.as_bytes()) {
        return ENDPOINT_REDACTED.to_string();
    }
    // Split into owned pieces first: replacing a path segment changes byte
    // offsets, so indices into the original tail would go stale mid-function.
    let tail = &trimmed[split + 3..];
    let (before_fragment, fragment) = match tail.find('#') {
        Some(at) => (&tail[..at], Some(tail[at + 1..].to_string())),
        None => (tail, None),
    };
    let (authority_and_path, query) = match before_fragment.find('?') {
        Some(at) => (
            &before_fragment[..at],
            Some(before_fragment[at + 1..].to_string()),
        ),
        None => (before_fragment, None),
    };
    let mut changed = false;

    let (mut authority, path) = match authority_and_path.find('/') {
        Some(at) => (&authority_and_path[..at], &authority_and_path[at..]),
        None => (authority_and_path, ""),
    };
    if let Some(at) = authority.rfind('@') {
        // Only the userinfo is secret; the host and port are the context an
        // error message needs to stay diagnosable.
        if !authority[..at].is_empty() && &authority[..at] != ENDPOINT_REDACTED {
            authority = &authority[at + 1..];
            changed = true;
        }
    }

    let mut segments: Vec<&str> = path.split('/').collect();
    for i in 0..segments.len().saturating_sub(1) {
        if credential_key(segments[i]) {
            segments[i + 1] = ENDPOINT_REDACTED;
            changed = true;
            break;
        }
    }
    let projected_path = segments.join("/");

    let mut query = query;
    if let Some(ref mut value) = query {
        if value.contains(';') {
            *value = ENDPOINT_REDACTED.to_string();
            changed = true;
        } else {
            project_query(value, &mut changed);
        }
    }
    let mut fragment = fragment;
    if let Some(ref mut value) = fragment {
        if value.contains('=') {
            project_query(value, &mut changed);
        }
    }
    if !changed {
        return raw.to_string();
    }
    let mut out = format!("{scheme}://{authority}{projected_path}");
    if let Some(value) = query {
        out.push('?');
        out.push_str(&value);
    }
    if let Some(value) = fragment {
        out.push('#');
        out.push_str(&value);
    }
    out
}

fn endpoint(bytes: &[u8], at: usize) -> Option<(usize, usize)> {
    let start = scheme_end(bytes, at)?;
    let mut end = start;
    while end < bytes.len()
        && !ascii_space(bytes[end])
        && !matches!(bytes[end], b'<' | b'>')
    {
        end += 1;
    }
    if end == start {
        return None;
    }
    Some((at, end))
}

fn redact_endpoints(text: &str) -> String {
    let bytes = text.as_bytes();
    let mut out = String::with_capacity(text.len());
    let mut last = 0;
    let mut at = 0;
    while at < bytes.len() {
        if let Some((start, end)) = endpoint(bytes, at) {
            let mut core = end;
            while core > start && matches!(bytes[core - 1], b':' | b',' | b'.' | b')') {
                core -= 1;
            }
            out.push_str(&text[last..start]);
            out.push_str(&project_endpoint(&text[start..core]));
            out.push_str(&text[core..end]);
            last = end;
            at = end;
        } else {
            at += 1;
        }
    }
    if last == 0 {
        return text.to_string();
    }
    out.push_str(&text[last..]);
    out
}

// ---- public API ------------------------------------------------------------

/// Masks credential-like shapes in a line for diagnostics and exports.
pub fn redact(line: &str) -> String {
    if line.is_empty() {
        return String::new();
    }
    let mut s = redact_pem_blocks(line);
    s = redact_url_user_info(&s);
    let mut key_values = String::new();
    redact_key_values(&s, Some(&mut key_values));
    s = key_values;
    s = redact_cookies(&s);
    s = substitute(&s, bearer_token, |m| {
        let token = m.strip_prefix("Bearer").unwrap_or(m).trim();
        if token.len() == m.len() {
            format!("Bearer {REDACTED}")
        } else {
            format!("Bearer {}", mask(token))
        }
    });
    s = mask_known_shapes(&s);
    s
}

/// The allocation-free form of `redact(line) != line`: every rule is probed on
/// the original bytes, and an earlier rule changing a region can only make a
/// later probe redundant, never turn a hit into a miss.
pub fn contains_secret(line: &str) -> bool {
    if line.is_empty() {
        return false;
    }
    let bytes = line.as_bytes();
    if has_pem_private_key(bytes) || url_user_info_would_change(bytes) {
        return true;
    }
    if redact_key_values(line, None) || cookies_would_change(bytes) {
        return true;
    }
    if any_match(bytes, bearer_token)
        || any_match(bytes, openai_key)
        || any_match(bytes, github_token)
        || any_match(bytes, slack_token)
        || any_match(bytes, aws_access_key)
        || any_match(bytes, jwt)
    {
        return true;
    }
    false
}

/// Stronger scrub for stderr and external error boundaries: known token
/// shapes, partially masked credentials, prose-form keys, and opaque tokens
/// carrying a digit or mixed case.
pub fn redact_credentials(text: &str) -> String {
    if text.is_empty() {
        return String::new();
    }
    let endpoints = redact_endpoints(text);
    let s = redact(&endpoints);
    let s = redact_context(&s);
    let s = collapse_masked(&s);
    redact_opaque_tokens(&s)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn dotenv_and_ssh_names_are_sensitive() {
        // .env 是标准 dotenv 文件名，必须拦截。
        assert!(sensitive_file_name(".env"));
        // 大小写变体不应成为绕过文件名检查的手段。
        assert!(sensitive_file_name(".ENV"));
        // .env.production 这类变体同样携带真实配置。
        assert!(sensitive_file_name(".env.production"));
        // 模板文件通常会被提交，不能当成敏感文件误报。
        assert!(!sensitive_file_name(".env.example"));
        assert!(!sensitive_file_name(".env.sample"));
        assert!(!sensitive_file_name(".env.template"));
        // 默认 SSH 私钥名逐一命中。
        assert!(sensitive_file_name("id_rsa"));
        assert!(sensitive_file_name("ID_ED25519"));
        // 公钥不携带私钥材料，不应拦截。
        assert!(!sensitive_file_name("id_ed25519.pub"));
        // .pem / .key / .p12 / .pfx 都是私钥或证书容器。
        assert!(sensitive_file_name("server.pem"));
        assert!(sensitive_file_name("id.KEY"));
        assert!(sensitive_file_name("bundle.p12"));
        assert!(sensitive_file_name("cert.pfx"));
        // 普通源码文件名不能误报。
        assert!(!sensitive_file_name("keyboard.go"));
        assert!(!sensitive_file_name("monkey.txt"));
    }

    #[test]
    fn github_token_is_masked() {
        // ghp_ 前缀的 GitHub token 裸出现在文本里也要打码。
        let token = "ghp_abcdefghijklmnopqrstuvwxyz0123456789";
        assert!(contains_secret(token));
        let got = redact(token);
        assert!(!got.contains(token));
        assert!(got.starts_with("ghp_"));
    }

    #[test]
    fn aws_access_key_is_masked() {
        // AKIA 开头的 AWS access key 固定 20 字符，属于已知形状。
        let key = "AKIA1234567890ABCDEF";
        assert!(contains_secret(key));
        let got = redact(key);
        assert!(!got.contains(key));
        assert!(got.starts_with("AKIA"));
    }

    #[test]
    fn openai_key_is_masked() {
        // sk- 前缀的 OpenAI key 保留短前缀便于排查，中段打码。
        let key = "sk-proj-abcdefghijklmnopqrst";
        assert!(contains_secret(key));
        let got = redact(key);
        assert!(!got.contains(key));
        assert!(got.starts_with("sk-pr"));
    }

    #[test]
    fn pem_private_key_block_is_masked() {
        // PEM 私钥块：头尾保留，base64 载荷整段替换。
        let body = "MIIEvQIBADANBgkqhkiG9w0BAQEFAASCBKcwggSjAgEAAoIBAQD1234567890";
        let block = format!("-----BEGIN RSA PRIVATE KEY-----\n{body}\n-----END RSA PRIVATE KEY-----\n");
        assert!(contains_secret(&block));
        let got = redact(&block);
        assert!(!got.contains(body));
        assert!(got.contains("-----BEGIN RSA PRIVATE KEY-----"));
        assert!(got.contains("-----END RSA PRIVATE KEY-----"));
    }

    #[test]
    fn password_assignment_is_masked() {
        // 短密码赋值整段替换为 [redacted]。
        let line = "DB_PASSWORD=hunter2";
        assert!(contains_secret(line));
        assert_eq!(redact(line), "DB_PASSWORD=[redacted]");
        // 引号包裹的长密码同样不能泄漏。
        let quoted = "DB_PWD='hunter2-swordfish'";
        assert!(contains_secret(quoted));
        assert!(!redact(quoted).contains("hunter2-swordfish"));
        // PWD / OLDPWD 是工作目录变量，Reasonix 明确放行。
        assert!(!contains_secret("PWD=/home/user/project"));
        assert!(!contains_secret("OLDPWD=/home/user"));
    }

    #[test]
    fn ordinary_text_is_not_flagged() {
        // 普通提交说明不应触发闸门。
        let plain = "commit: update the README with build instructions and release notes";
        assert!(!contains_secret(plain));
        assert_eq!(redact(plain), plain);
        assert_eq!(redact_credentials(plain), plain);
        // 无凭据的普通 URL 也不应被 stderr 脱敏改写。
        let url = "docs are at https://example.com/guide/start";
        assert!(!contains_secret(url));
        assert_eq!(redact(url), url);
        assert_eq!(redact_credentials(url), url);
    }

    #[test]
    fn stderr_scrubs_prose_and_partial_masks() {
        // stderr 里的散文形式 "api key: ..." 也要脱敏。
        let err = "provider rejected api key: relaykey_abcdefghijklmnop";
        let got = redact_credentials(err);
        assert!(!got.contains("relaykey_abcdefghijklmnop"));
        assert!(got.contains("api key"));
        // 已经打码但残留尾缀的凭据要进一步收敛。
        let partial = "provider rejected token ****ae54";
        assert!(!redact_credentials(partial).contains("ae54"));
    }

    #[test]
    fn redaction_is_idempotent() {
        // 会话/暂存路径会二次脱敏，重复调用必须字节不变。
        let input = "DEEPSEEK_API_KEY=sk-real-secret-value-123456\nAuthorization: Bearer ghp_abcdefghijklmnopqrstuvwxyz\nDB_PWD='hunter2-swordfish'";
        let once = redact(input);
        assert_eq!(redact(&once), once);
        let once_err = redact_credentials(input);
        assert_eq!(redact_credentials(&once_err), once_err);
    }
}
