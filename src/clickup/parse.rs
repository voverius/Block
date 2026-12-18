use serde_json::Value;

/// Maps a ClickUp status (name and type) onto Block's four statuses.
pub fn map_status(name: &str, kind: &str) -> &'static str {
    let name_lower = name.trim().to_ascii_lowercase();
    if name_lower == "cancelled" || name_lower == "canceled" {
        return "cancelled";
    }
    if kind == "done" || kind == "closed" {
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

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn status_done_and_closed_types_are_complete() {
        assert_eq!(map_status("COMPLETE", "closed"), "complete");
        assert_eq!(map_status("shipped", "done"), "complete");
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
}
