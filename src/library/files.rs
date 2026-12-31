//! Reads the files of the daily run (`books.json`, `films.json`) into rows of `titles`.

use std::collections::HashMap;

use serde::Deserialize;
use serde_json::{Map, Value, json};
use time::OffsetDateTime;
use time::format_description::well_known::Rfc3339;

/// `books.json`: the shelves with their books, and how the run went.
#[derive(Deserialize)]
pub struct Books {
    catalogue: HashMap<String, Shelf>,
    #[serde(default)]
    status: Status,
    #[serde(default)]
    harmony: Harmony,
}

#[derive(Deserialize)]
struct Shelf {
    #[serde(default)]
    books: Vec<Book>,
}

#[derive(Default, Deserialize)]
#[serde(rename_all = "camelCase", default)]
struct Status {
    alert: Option<String>,
    discovered_at: Option<String>,
}

/// Star ratings of the owner's notes. They count where Goodreads has none.
#[derive(Default, Deserialize)]
struct Harmony {
    #[serde(default)]
    notes: HashMap<String, Note>,
}

#[derive(Deserialize)]
struct Note {
    gid: Option<String>,
    stars: Option<f64>,
}

#[derive(Deserialize)]
struct Book {
    id: String,
    t: String,
    a: Option<String>,
    st: String,
    #[serde(default)]
    g: Vec<String>,
    gr: Option<f64>,
    #[serde(default)]
    n: i64,
    my: Option<f64>,
    ad: Option<Value>,
    dr: Option<Value>,
    s: Option<i64>,
    #[serde(default)]
    au: bool,
    #[serde(default)]
    e: bool,
    sr: Option<String>,
    sp: Option<f64>,
    sx: Option<Later>,
    src: Option<String>,
    ab: Option<String>,
    yr: Option<i64>,
    pg: Option<i64>,
    hl: Option<f64>,
}

/// The later books of a series, given with its first one.
#[derive(Deserialize)]
struct Later {
    n: i64,
    gr: Option<f64>,
    lo: Option<f64>,
}

#[derive(Deserialize)]
pub struct Film {
    id: String,
    t: String,
    ty: String,
    yr: Option<i64>,
    yr2: Option<i64>,
    #[serde(default)]
    g: Vec<String>,
    #[serde(default)]
    d: Vec<String>,
    gr: Option<f64>,
    #[serde(default)]
    n: i64,
    my: Option<f64>,
    own: Option<i64>,
    wl: Option<i64>,
    ad: Option<Value>,
    dr: Option<Value>,
    nw: Option<Value>,
    rd: Option<Value>,
    ab: Option<String>,
    rt: Option<i64>,
    ts: Option<f64>,
    #[serde(default)]
    sim: Vec<String>,
    ss: Option<Value>,
    sn: Option<i64>,
    eps: Option<i64>,
    q: Option<String>,
}

/// `20250501` (a number or text) as `2025-05-01`; anything else is no date.
fn day(value: &Option<Value>) -> Option<String> {
    let text = match value.as_ref()? {
        Value::String(text) => text.clone(),
        Value::Number(number) => number.to_string(),
        _ => return None,
    };
    if text.len() == 10 && text.is_ascii() && text.as_bytes()[4] == b'-' {
        return Some(text);
    }
    let digits = text.len() == 8 && text.bytes().all(|b| b.is_ascii_digit());
    digits.then(|| format!("{}-{}-{}", &text[..4], &text[4..6], &text[6..]))
}

pub fn instant_ms(text: &str) -> Option<i64> {
    let at = OffsetDateTime::parse(text, &Rfc3339).ok()?;
    Some((at.unix_timestamp_nanos() / 1_000_000) as i64)
}

/// Facts without the ones that are unknown, off or empty.
fn facts(pairs: Vec<(&str, Value)>) -> Value {
    let empty = |v: &Value| match v {
        Value::Null | Value::Bool(false) => true,
        Value::Array(list) => list.is_empty(),
        Value::Object(map) => map.is_empty(),
        _ => false,
    };
    let kept = pairs.into_iter().filter(|(_, v)| !empty(v));
    Value::Object(kept.map(|(k, v)| (k.to_string(), v)).collect::<Map<_, _>>())
}

impl Books {
    pub fn alert(&self) -> Option<&str> {
        self.status.alert.as_deref().filter(|text| !text.is_empty())
    }

    pub fn discovered_at(&self) -> Option<i64> {
        instant_ms(self.status.discovered_at.as_deref()?)
    }

    pub fn titles(self) -> Result<Vec<Value>, String> {
        let stars: HashMap<String, f64> = self
            .harmony
            .notes
            .into_values()
            .filter_map(|note| Some((note.gid?, note.stars?)))
            .collect();
        let books = self.catalogue.into_values().flat_map(|shelf| shelf.books);
        books.map(|book| book.title(&stars)).collect()
    }
}

impl Book {
    fn title(self, stars: &HashMap<String, f64>) -> Result<Value, String> {
        let state = match self.st.as_str() {
            "read" => "finished",
            "dnf" => "dropped",
            "owned" | "reading" | "want" | "unavailable" | "found" => &self.st,
            other => return Err(format!("book {}: unknown st {other:?}", self.id)),
        };
        let rated = self.my.filter(|my| *my > 0.0);
        let rated = rated.or_else(|| stars.get(&self.id).copied());
        let series = self.sr.map(|name| {
            let later = self
                .sx
                .map(|x| json!({"count": x.n, "rating": x.gr, "lowest": x.lo}));
            json!({"name": name, "position": self.sp, "later": later})
        });
        Ok(json!({
            "id": self.id,
            "kind": "book",
            "state": state,
            "name": self.t,
            "creators": self.a.into_iter().collect::<Vec<_>>(),
            "genres": self.g,
            "year": self.yr,
            "about": self.ab,
            "rating": self.gr.filter(|rating| *rating > 0.0),
            "votes": self.n,
            "my_rating": rated,
            "added_on": day(&self.ad),
            "finished_on": day(&self.dr),
            "facts": facts(vec![
                ("shelf", json!(self.s)),
                ("audio", json!(self.au)),
                ("ebook", json!(self.e)),
                ("series", json!(series)),
                ("source", json!(self.src)),
                ("pages", json!(self.pg)),
                ("hours", json!(self.hl)),
            ]),
        }))
    }
}

impl Film {
    pub fn title(self) -> Result<Value, String> {
        let kind = match self.ty.as_str() {
            "m" => "movie",
            "s" => "show",
            other => return Err(format!("film {}: unknown ty {other:?}", self.id)),
        };
        let on = |flag: Option<i64>| flag.is_some_and(|n| n > 0);
        let rated = self.my.filter(|my| *my > 0.0);
        let state = if rated.is_some() {
            "finished"
        } else if on(self.own) {
            "owned"
        } else if on(self.wl) {
            "want"
        } else {
            "found"
        };
        Ok(json!({
            "id": self.id,
            "kind": kind,
            "state": state,
            "name": self.t,
            "creators": self.d,
            "genres": self.g,
            "year": self.yr,
            "about": self.ab,
            "rating": self.gr,
            "votes": self.n,
            "my_rating": rated,
            "added_on": day(&self.ad),
            "finished_on": day(&self.dr),
            "facts": facts(vec![
                ("on_drive", json!(on(self.own))),
                ("minutes", json!(self.rt)),
                ("last_year", json!(self.yr2)),
                ("taste", json!(self.ts)),
                ("similar_to", json!(self.sim)),
                ("released_on", json!(day(&self.rd))),
                ("new_episodes_on", json!(day(&self.nw))),
                ("seasons_on_drive", json!(self.ss)),
                ("seasons", json!(self.sn)),
                ("episodes", json!(self.eps)),
                ("quality", json!(self.q)),
            ]),
        }))
    }
}
