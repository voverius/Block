#!/usr/bin/env bash
# Versions of Block. Every pull request into master is one version: `Cargo.toml` holds its number
# and the top section of CHANGELOG.md says what it changes. The tag and the GitHub release follow
# by themselves after the merge.
# Usage: scripts/release.sh new                        add the section of this pull request
#        scripts/release.sh final [major|minor|patch]  set its version and date before the merge
#        scripts/release.sh check                      fail unless it is ready to merge (CI)
#        scripts/release.sh version                    print the version as its tag
#        scripts/release.sh notes                      print the top section without its heading
# `final` picks patch when the section only has fixes, else minor. The first version ever is the
# one in Cargo.toml. `check` also refuses a version in PR_TITLE, and a PR_BODY without the headings
# of the pull request template, when those are set.
set -euo pipefail
cd "$(dirname "$0")/.."

groups='Added Changed Fixed Removed'

fail() { printf 'release: %s\n' "$*" >&2; exit 1; }
# rewrite <file> <awk arguments>: replaces the file with what awk makes of it.
rewrite() {
  local file=$1 text
  shift
  text=$(awk "$@" "$file")
  printf '%s\n' "$text" >"$file"
}
# The line after `name = "block"` holds the version in both Cargo files.
version_in() { awk -F'"' 'own { print $2; exit } { own = /^name = "block"$/ }' "$1"; }
latest() {
  git tag --list 'v*' --sort=-v:refname | grep -Ex 'v[0-9]+\.[0-9]+\.[0-9]+' | head -n 1 || true
}
bump() { # <version> <major|minor|patch>
  local major minor patch
  IFS=. read -r major minor patch <<<"${1#v}"
  case $2 in
    major) echo "$((major + 1)).0.0" ;;
    minor) echo "$major.$((minor + 1)).0" ;;
    patch) echo "$major.$minor.$((patch + 1))" ;;
    *) fail "unknown step $2, use major, minor or patch" ;;
  esac
}
heading() { grep -m 1 '^## \[' CHANGELOG.md || fail 'CHANGELOG.md has no section'; }
# The version in the top heading, or "Unreleased".
top() { heading | sed 's/^## \[\([^]]*\)\].*/\1/'; }
section() { awk '/^## \[/ { if (seen++) exit; next } seen' CHANGELOG.md; }
open_section() {
  [ -z "$(latest)" ] || [ "$(top)" != "$(latest)" ] ||
    fail "the top section, $(top), is already released: run scripts/release.sh new"
}

new() {
  local text='## [Unreleased]' group
  [ "$(top)" != Unreleased ] || return 0
  [ -n "$(latest)" ] && [ "$(top)" = "$(latest)" ] ||
    fail "the top section, $(top), is not released yet: add to that one"
  for group in $groups; do text+="\n### $group\n- <entry>\n"; done
  rewrite CHANGELOG.md -v text="$text\n" '/^## \[/ && !done++ { print text } { print }'
}

final() {
  local version step=${1:-}
  open_section
  # Groups nobody filled in go away.
  rewrite CHANGELOG.md '
    /^### / { group = $0; next }
    group != "" && /^- <entry>$/ { group = ""; empty = 1; next }
    group != "" { print group; group = "" }
    empty && /^$/ { empty = 0; next }
    { empty = 0; print }'
  if [ -z "$(latest)" ]; then
    version=$(version_in Cargo.toml)
  else
    if [ -z "$step" ]; then
      step=minor
      [ "$(section | grep '^### ')" != '### Fixed' ] || step='patch'
    fi
    version=$(bump "$(latest)" "$step")
  fi
  rewrite CHANGELOG.md -v line="## [v$version] - $(date +%F)" \
    '/^## \[/ && !done++ { print line; next } { print }'
  for file in Cargo.toml Cargo.lock; do
    rewrite "$file" -v line="version = \"$version\"" \
      'own { print line; own = 0; next } { own = /^name = "block"$/; print }'
  done
  check
}

check() {
  local version last found
  version=$(version_in Cargo.toml)
  last=$(latest)
  ! grep -qiE 'v?[0-9]+\.[0-9]+\.[0-9]+' <<<"${PR_TITLE:-}" ||
    fail "the pull request title must not carry the version: $PR_TITLE"
  open_section
  [ "$(top)" != Unreleased ] ||
    fail 'the changelog still says [Unreleased]: run scripts/release.sh final'
  ! grep -q '<entry>' <<<"$(section)" || fail 'the changelog still has a line without text: <entry>'
  grep -qEx '## \[v[0-9]+\.[0-9]+\.[0-9]+\] - [0-9]{4}-[0-9]{2}-[0-9]{2}' <<<"$(heading)" ||
    fail "the top heading must read \"## [vX.Y.Z] - YYYY-MM-DD\", not \"$(heading)\""
  [ "$(top)" = "v$version" ] || fail "CHANGELOG.md says $(top), Cargo.toml v$version"
  [ "$(version_in Cargo.lock)" = "$version" ] ||
    fail "Cargo.lock says v$(version_in Cargo.lock), Cargo.toml v$version"
  if [ -n "$last" ]; then
    case $version in
      "$(bump "$last" major)" | "$(bump "$last" minor)" | "$(bump "$last" patch)") ;;
      *) fail "v$version does not follow $last: run scripts/release.sh final" ;;
    esac
  fi
  found=$(section | sed -n 's/^### //p')
  [ -n "$found" ] || fail "v$version has no changes in the changelog"
  # Known groups in their fixed order, each once.
  [ "$found" = "$(for group in $groups; do grep -Fx "$group" <<<"$found" | head -n 1; done)" ] ||
    fail "groups must be, in this order: $groups"
  found=$(section | grep -vE '^$|^### |^- `[^`]+` - [^ ]|^  [^ ]' || true)
  [ -z "$found" ] || fail "changelog lines read \"- \`<subject>\` - <what changed>\", not: $found"
  found=$(section | awk 'length > 100')
  [ -z "$found" ] || fail "changelog lines over 100 characters: $found"
  if [ -n "${PR_BODY+set}" ]; then
    while IFS= read -r line; do
      grep -qFx -- "$line" <<<"${PR_BODY//$'\r'/}" ||
        fail "the pull request description has no line \"$line\""
    done < <(echo "# v$version - ${PR_TITLE:-}"; grep '^## ' .github/pull_request_template.md)
  fi
  echo "v$version is ready"
}

case ${1:-} in
  new | check | version | notes) [ $# -eq 1 ] || fail "$1 takes no argument" ;;
  final) [ $# -le 2 ] || fail 'final takes one argument at most' ;;
esac
case ${1:-} in
  new) new ;;
  final) final "${2:-}" ;;
  check) check ;;
  version) echo "v$(version_in Cargo.toml)" ;;
  # One line per entry, since GitHub would show the wraps as line breaks.
  notes) section | awk '
    /^  / { text = text " " substr($0, 3); next }
    text != "" { print text }
    { text = $0 }
    $0 == "" && seen { print "" }
    $0 != "" { seen = 1 }
    END { if (text != "") print text }' ;;
  *) sed -n '2,13s/^# \{0,1\}//p' "$0" >&2; exit 2 ;;
esac
