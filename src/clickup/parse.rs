use serde_json::{Value, json};

/// Maps a ClickUp status (name and type) onto Block's four statuses.
pub fn map_status(name: &str, kind: &str) -> &'static str {
    let name_lower = name.trim().to_ascii_lowercase();
    if name_lower == "cancelled" || name_lower == "canceled" {
        return "cancelled";
    }
    if kind == "done" {
        // ClickUp's `done` group mixes finished and abandoned outcomes: decide by meaning.
        let abandoned = matches!(
            name_lower.as_str(),
            "migrated" | "rejected" | "skipped" | "declined" | "abandoned" | "won't do" | "wont do"
        );
        return if abandoned { "cancelled" } else { "complete" };
    }
    if kind == "closed" {
        return "complete";
    }
    if kind == "custom" || name.trim().eq_ignore_ascii_case("in progress") {
        return "in_progress";
    }
    "todo"
}

/// Integer that ClickUp sends as a number or a numeric string; `None` when null or unparsable.
pub fn int(value: Option<&Value>) -> Option<i64> {
    match value? {
        Value::Number(number) => number
            .as_i64()
            .or_else(|| number.as_f64().map(|float| float as i64)),
        Value::String(text) => {
            let text = text.trim();
            text.parse::<i64>()
                .ok()
                .or_else(|| text.parse::<f64>().ok().map(|float| float as i64))
        }
        _ => None,
    }
}

/// Fractional number (such as `orderindex`) sent as a number or a numeric string.
pub fn float(value: Option<&Value>) -> Option<f64> {
    match value? {
        Value::Number(number) => number.as_f64(),
        Value::String(text) => text.trim().parse().ok(),
        _ => None,
    }
}

/// Millisecond timestamp; zero and negatives mean "not set" in ClickUp.
pub fn timestamp(value: Option<&Value>) -> Option<i64> {
    int(value).filter(|millis| *millis > 0)
}

/// Identifier that ClickUp sends as a string or a number.
pub fn id(value: Option<&Value>) -> Option<String> {
    match value? {
        Value::String(text) if !text.is_empty() => Some(text.clone()),
        Value::Number(number) => Some(number.to_string()),
        _ => None,
    }
}

/// Username list of a task's `assignees`, as a JSON array; `None` when nobody is assigned.
pub fn usernames(people: Option<&Value>) -> Option<String> {
    let names: Vec<&str> = people?
        .as_array()?
        .iter()
        .filter_map(|person| person.get("username").and_then(Value::as_str))
        .collect();
    (!names.is_empty()).then(|| serde_json::to_string(&names).unwrap_or_default())
}

/// Parses `YYYY-MM-DD` to milliseconds at midnight UTC.
pub fn parse_date(text: &str) -> Option<i64> {
    let mut parts = text.trim().splitn(3, '-');
    let year: i64 = parts.next()?.parse().ok()?;
    let month: i64 = parts.next()?.parse().ok()?;
    let day: i64 = parts.next()?.parse().ok()?;
    if !(1..=12).contains(&month) || !(1..=31).contains(&day) {
        return None;
    }
    let shifted_year = if month <= 2 { year - 1 } else { year };
    let era = shifted_year.div_euclid(400);
    let year_of_era = shifted_year - era * 400;
    let month_index = (month + 9) % 12;
    let day_of_year = (153 * month_index + 2) / 5 + day - 1;
    let day_of_era = year_of_era * 365 + year_of_era / 4 - year_of_era / 100 + day_of_year;
    let days = era * 146_097 + day_of_era - 719_468;
    Some(days * 86_400_000)
}

/// Block's view type for a ClickUp one; `None` for types that are not worth keeping.
pub fn view_type(clickup_type: &str) -> Option<&'static str> {
    match clickup_type {
        "location_overview" | "conversation" => None,
        "list" => Some("list"),
        "board" => Some("board"),
        "calendar" => Some("calendar"),
        _ => Some("other"),
    }
}

/// Sort group of a Block view type: list, board, calendar, then everything else.
pub fn view_type_rank(block_type: &str) -> u8 {
    match block_type {
        "list" => 0,
        "board" => 1,
        "calendar" => 2,
        _ => 3,
    }
}

/// Field name of a ClickUp view: built-in names stay, `cf_<uuid>` becomes `cf:<block id>`
/// when `field_of` knows the uuid, null becomes `none`.
fn view_field(value: Option<&Value>, field_of: &dyn Fn(&str) -> Option<String>) -> Option<String> {
    let name = value?.as_str()?;
    match name.strip_prefix("cf_") {
        Some(uuid) => Some(
            field_of(uuid)
                .map(|id| format!("cf:{id}"))
                .unwrap_or_else(|| name.to_string()),
        ),
        None => Some(name.to_string()),
    }
}

fn view_dir(value: Option<&Value>) -> i64 {
    if int(value) == Some(-1) { -1 } else { 1 }
}

fn view_array<'a>(section: Option<&'a Value>, key: &str) -> Vec<&'a Value> {
    let mut items: Vec<&Value> = section
        .and_then(|section| section.get(key))
        .and_then(Value::as_array)
        .map(|items| items.iter().collect())
        .unwrap_or_default();
    items.sort_by_key(|item| int(item.get("idx")).unwrap_or(i64::MAX));
    items
}

/// Normalised settings of a ClickUp view (see migration 0008). `field_of` maps a custom field
/// uuid to its `field_defs.id`, `container_of` a ClickUp container id to its Block id.
pub fn view_settings(
    view: &Value,
    field_of: &dyn Fn(&str) -> Option<String>,
    container_of: &dyn Fn(&str) -> Option<String>,
) -> Value {
    let grouping = view.get("grouping");
    let field = view_field(grouping.and_then(|group| group.get("field")), field_of)
        .unwrap_or_else(|| if grouping.is_some() { "none" } else { "status" }.to_string());
    let collapsed = grouping
        .and_then(|group| group.get("collapsed"))
        .and_then(Value::as_array)
        .cloned()
        .unwrap_or_default();
    let sorting: Vec<Value> = view_array(view.get("sorting"), "fields")
        .into_iter()
        .filter_map(|sort| {
            let field = view_field(sort.get("field"), field_of)?;
            Some(json!({"field": field, "dir": view_dir(sort.get("dir"))}))
        })
        .collect();
    let filters = view.get("filters");
    let filter_fields: Vec<Value> = view_array(filters, "fields")
        .into_iter()
        .filter_map(|filter| {
            let field = view_field(filter.get("field"), field_of)?;
            let values = filter
                .get("values")
                .and_then(Value::as_array)
                .cloned()
                .unwrap_or_default();
            let values = if field == "location" {
                values
                    .iter()
                    .filter_map(|place| {
                        let block = container_of(&id(place.get("id"))?)?;
                        Some(json!({"id": block, "type": place.get("type")}))
                    })
                    .collect()
            } else {
                values
            };
            Some(json!({
                "field": field,
                "op": filter.get("op").and_then(Value::as_str).unwrap_or("EQ"),
                "values": values,
            }))
        })
        .collect();
    let columns: Vec<Value> = view_array(view.get("columns"), "fields")
        .into_iter()
        .filter_map(|column| {
            let field = view_field(column.get("field"), field_of)?;
            let calc = column
                .get("calculation")
                .and_then(|calc| calc.get("func"))
                .and_then(Value::as_str);
            Some(json!({
                "field": field,
                "width": float(column.get("width")).unwrap_or(100.0),
                "hidden": column.get("hidden").and_then(Value::as_bool).unwrap_or(false),
                "calc": calc,
            }))
        })
        .collect();
    let options: serde_json::Map<String, Value> = view
        .get("settings")
        .and_then(Value::as_object)
        .map(|settings| {
            settings
                .iter()
                .filter(|(_, value)| !(value.is_null() || value.is_array() || value.is_object()))
                .map(|(key, value)| (key.clone(), value.clone()))
                .collect()
        })
        .unwrap_or_default();
    json!({
        "grouping": {"field": field, "dir": view_dir(grouping.and_then(|g| g.get("dir"))),
                     "collapsed": collapsed},
        "sorting": sorting,
        "filters": {
            "op": filters.and_then(|f| f.get("op")).and_then(Value::as_str)
                .filter(|op| op.eq_ignore_ascii_case("or")).map_or("AND", |_| "OR"),
            "show_closed": filters.and_then(|f| f.get("show_closed"))
                .and_then(Value::as_bool).unwrap_or(false),
            "search": filters.and_then(|f| f.get("search")).and_then(Value::as_str).unwrap_or(""),
            "fields": filter_fields,
        },
        "columns": columns,
        "settings": options,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn status_closed_is_complete_and_done_follows_its_meaning() {
        assert_eq!(map_status("COMPLETE", "closed"), "complete");
        assert_eq!(map_status("shipped", "done"), "complete");
        assert_eq!(map_status("migrated", "done"), "cancelled");
        assert_eq!(map_status("rejected", "done"), "cancelled");
        assert_eq!(map_status("cancelled", "done"), "cancelled");
    }

    #[test]
    fn status_in_progress_by_name_or_custom_type() {
        assert_eq!(map_status("In Progress", "open"), "in_progress");
        assert_eq!(map_status("IN PROGRESS", "custom"), "in_progress");
        assert_eq!(map_status("review", "custom"), "in_progress");
    }

    #[test]
    fn status_otherwise_todo() {
        assert_eq!(map_status("TO DO", "open"), "todo");
        assert_eq!(map_status("", ""), "todo");
    }

    #[test]
    fn cancelled_by_name_wins_over_the_type() {
        assert_eq!(map_status("Cancelled", "custom"), "cancelled");
        assert_eq!(map_status(" canceled ", "closed"), "cancelled");
        assert_eq!(map_status("CANCELLED", "open"), "cancelled");
    }

    #[test]
    fn done_wins_over_in_progress_name() {
        assert_eq!(map_status("in progress", "done"), "complete");
    }

    #[test]
    fn integers_arrive_as_strings_or_numbers() {
        assert_eq!(int(Some(&json!("1700000000000"))), Some(1_700_000_000_000));
        assert_eq!(
            int(Some(&json!(1_700_000_000_000_i64))),
            Some(1_700_000_000_000)
        );
        assert_eq!(int(Some(&json!(12.0))), Some(12));
        assert_eq!(int(Some(&json!("-5"))), Some(-5));
        assert_eq!(int(Some(&json!(null))), None);
        assert_eq!(int(Some(&json!(""))), None);
        assert_eq!(int(Some(&json!("abc"))), None);
        assert_eq!(int(None), None);
    }

    #[test]
    fn floats_arrive_as_strings_or_numbers() {
        assert_eq!(float(Some(&json!("3.5"))), Some(3.5));
        assert_eq!(float(Some(&json!(2))), Some(2.0));
        assert_eq!(float(Some(&json!(null))), None);
    }

    #[test]
    fn timestamps_treat_zero_and_negative_as_absent() {
        assert_eq!(timestamp(Some(&json!("0"))), None);
        assert_eq!(timestamp(Some(&json!(0))), None);
        assert_eq!(
            timestamp(Some(&json!("1700000000000"))),
            Some(1_700_000_000_000)
        );
    }

    #[test]
    fn ids_arrive_as_strings_or_numbers() {
        assert_eq!(id(Some(&json!("abc"))), Some("abc".to_string()));
        assert_eq!(id(Some(&json!(183))), Some("183".to_string()));
        assert_eq!(id(Some(&json!(null))), None);
        assert_eq!(id(Some(&json!(""))), None);
    }

    #[test]
    fn dates_parse_to_midnight_utc() {
        assert_eq!(parse_date("1970-01-02"), Some(86_400_000));
        assert_eq!(parse_date("2018-01-01"), Some(1_514_764_800_000));
        assert_eq!(parse_date("2024-02-29"), Some(1_709_164_800_000));
        assert_eq!(parse_date("2018-13-01"), None);
        assert_eq!(parse_date("nope"), None);
    }

    fn field_of(uuid: &str) -> Option<String> {
        (uuid == "abc-1").then(|| "fd1".to_string())
    }

    fn container_of(id: &str) -> Option<String> {
        (id == "100").then(|| "c100".to_string())
    }

    #[test]
    fn view_types_map_and_skip() {
        assert_eq!(view_type("board"), Some("board"));
        assert_eq!(view_type("gantt"), Some("other"));
        assert_eq!(view_type("conversation"), None);
        assert_eq!(view_type("location_overview"), None);
        assert!(view_type_rank("list") < view_type_rank("board"));
        assert!(view_type_rank("calendar") < view_type_rank("other"));
    }

    #[test]
    fn view_settings_normalise_and_map_fields() {
        let view = json!({
            "grouping": {"field": "cf_abc-1", "dir": -1, "collapsed": ["x", null]},
            "sorting": {"fields": [{"field": "dueDate", "dir": -1, "idx": 1},
                                   {"field": "cf_zzz", "dir": 1, "idx": 0}]},
            "filters": {"op": "OR", "search": "q", "show_closed": true, "fields": [
                {"field": "status", "op": "EQ", "values": ["open"], "idx": 0},
                {"field": "location", "op": "ANY", "idx": 1, "values": [
                    {"id": "100", "type": "category"}, {"id": "999", "type": "space"}]}]},
            "columns": {"fields": [
                {"field": "name", "idx": 1, "width": 350, "hidden": true},
                {"field": "cf_abc-1", "idx": 0, "width": 100, "hidden": false,
                 "calculation": {"func": "sum", "unit": ""}}]},
            "settings": {"show_subtasks": 3, "show_task_ids": false, "x": null,
                         "ids": [1], "title": "t"}
        });
        let got = view_settings(&view, &field_of, &container_of);
        assert_eq!(got["grouping"]["field"], "cf:fd1");
        assert_eq!(got["grouping"]["dir"], -1);
        assert_eq!(got["grouping"]["collapsed"], json!(["x", null]));
        assert_eq!(
            got["sorting"],
            json!([{"field": "cf_zzz", "dir": 1}, {"field": "dueDate", "dir": -1}])
        );
        assert_eq!(got["filters"]["op"], "OR");
        assert_eq!(got["filters"]["show_closed"], true);
        assert_eq!(got["filters"]["search"], "q");
        assert_eq!(
            got["filters"]["fields"],
            json!([{"field": "status", "op": "EQ", "values": ["open"]},
                   {"field": "location", "op": "ANY",
                    "values": [{"id": "c100", "type": "category"}]}])
        );
        assert_eq!(
            got["columns"],
            json!([{"field": "cf:fd1", "width": 100.0, "hidden": false, "calc": "sum"},
                   {"field": "name", "width": 350.0, "hidden": true, "calc": null}])
        );
        assert_eq!(
            got["settings"],
            json!({"show_subtasks": 3, "show_task_ids": false, "title": "t"})
        );
    }

    #[test]
    fn view_settings_default_on_odd_json() {
        let got = view_settings(&json!("odd"), &field_of, &container_of);
        assert_eq!(
            got,
            json!({"grouping": {"field": "status", "dir": 1, "collapsed": []},
                   "sorting": [],
                   "filters": {"op": "AND", "show_closed": false, "search": "", "fields": []},
                   "columns": [], "settings": {}})
        );
        let none = view_settings(
            &json!({"grouping": {"field": null}}),
            &field_of,
            &container_of,
        );
        assert_eq!(none["grouping"]["field"], "none");
    }
}
