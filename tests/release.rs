//! `scripts/release.sh` in a throwaway repository.

use std::fs;
use std::path::Path;
use std::process::{Command, Output};

const PREAMBLE: &str = "# Changelog\n\nAbout this file.\n\n\n";
const FIRST: &str = "## [v0.1.0] - 2026-01-02\n### Added\n- `app` - the first version\n";

struct Repo(tempfile::TempDir);

impl Repo {
    /// A repository at version 0.1.0 whose changelog has these sections.
    fn new(sections: &str) -> Self {
        let repo = Self(tempfile::tempdir().unwrap());
        fs::create_dir(repo.path().join("scripts")).unwrap();
        let script = Path::new(env!("CARGO_MANIFEST_DIR")).join("scripts/release.sh");
        fs::copy(script, repo.path().join("scripts/release.sh")).unwrap();
        let other = "[[package]]\nname = \"axum\"\nversion = \"0.8.0\"\n\n";
        let own = "name = \"block\"\nversion = \"0.1.0\"\nedition = \"2024\"\n";
        repo.write("Cargo.toml", &format!("[package]\n{own}"));
        repo.write("Cargo.lock", &format!("{other}[[package]]\n{own}\n{other}"));
        repo.write("CHANGELOG.md", &format!("{PREAMBLE}{sections}"));
        repo.git(&["init", "-q"]);
        repo.git(&["add", "."]);
        repo.git(&["commit", "-q", "-m", "First"]);
        repo
    }

    /// The same after the release of 0.1.0.
    fn released() -> Self {
        let repo = Self::new(FIRST);
        repo.git(&["tag", "v0.1.0"]);
        repo
    }

    fn path(&self) -> &Path {
        self.0.path()
    }

    fn write(&self, file: &str, text: &str) {
        fs::write(self.path().join(file), text).unwrap();
    }

    fn read(&self, file: &str) -> String {
        fs::read_to_string(self.path().join(file)).unwrap()
    }

    fn git(&self, args: &[&str]) {
        let identity = ["-c", "user.name=Test", "-c", "user.email=test@localhost"];
        let status = Command::new("git")
            .args(identity)
            .args(args)
            .current_dir(self.path())
            .status();
        assert!(status.unwrap().success(), "git {args:?}");
    }

    fn release(&self, args: &[&str]) -> Output {
        self.release_titled(args, "Weekly goals")
    }

    fn release_titled(&self, args: &[&str], title: &str) -> Output {
        Command::new("bash")
            .arg("scripts/release.sh")
            .args(args)
            .env("PR_TITLE", title)
            .current_dir(self.path())
            .output()
            .unwrap()
    }

    fn passes(&self, args: &[&str]) -> String {
        let out = self.release(args);
        let stderr = String::from_utf8_lossy(&out.stderr);
        assert!(out.status.success(), "{args:?}: {stderr}");
        String::from_utf8(out.stdout).unwrap()
    }

    fn refuses(&self, args: &[&str], reason: &str) {
        let out = self.release(args);
        let stderr = String::from_utf8_lossy(&out.stderr);
        assert!(!out.status.success(), "{args:?} passed, not: {reason}");
        assert!(stderr.contains(reason), "{args:?}: {stderr}");
    }

    /// Fills in one group of the section that `new` made.
    fn entry(&self, group: &str, text: &str) {
        let changelog = self.read("CHANGELOG.md");
        let filled = changelog.replacen(
            &format!("### {group}\n- <entry>"),
            &format!("### {group}\n- {text}"),
            1,
        );
        assert_ne!(changelog, filled, "no empty group {group}");
        self.write("CHANGELOG.md", &filled);
    }
}

#[test]
fn the_first_version_is_the_one_in_cargo_toml() {
    let repo = Repo::new(&FIRST.replace("v0.1.0] - 2026-01-02", "Unreleased]"));
    repo.refuses(&["check"], "[Unreleased]");
    repo.passes(&["final"]);
    assert!(repo.read("CHANGELOG.md").contains("\n## [v0.1.0] - 2"));
    repo.passes(&["check"]);
}

#[test]
fn a_feature_makes_the_next_minor_version() {
    let repo = Repo::released();
    repo.refuses(&["check"], "already released");
    repo.refuses(&["final"], "already released");
    repo.passes(&["new"]);
    repo.passes(&["new"]);
    repo.refuses(&["check"], "[Unreleased]");
    repo.entry("Added", "`routines` - weekly goals");
    repo.entry("Fixed", "`timer` - stops at once");
    repo.passes(&["final"]);

    let changelog = repo.read("CHANGELOG.md");
    let (top, rest) = changelog.split_once("## [v0.1.0]").unwrap();
    let (heading, body) = top.split_once(" - 2").unwrap();
    assert_eq!(heading, format!("{PREAMBLE}## [v0.2.0]"));
    let expected = "### Added\n- `routines` - weekly goals\n\n\
                    ### Fixed\n- `timer` - stops at once\n\n\n";
    assert_eq!(body.split_once('\n').unwrap().1, expected);
    assert_eq!(rest, FIRST.strip_prefix("## [v0.1.0]").unwrap());
    let own = "name = \"block\"\nversion = \"0.2.0\"\n";
    assert!(repo.read("Cargo.toml").contains(own));
    assert!(repo.read("Cargo.lock").contains(own));
    assert_eq!(repo.read("Cargo.lock").matches("0.8.0").count(), 2);
    assert_eq!(repo.passes(&["notes"]).trim_end(), expected.trim_end());
    // GitHub shows a line break where the changelog only wraps.
    repo.write(
        "CHANGELOG.md",
        &changelog.replacen("weekly goals", "weekly\n  goals", 1),
    );
    assert_eq!(repo.passes(&["notes"]).trim_end(), expected.trim_end());
}

#[test]
fn fixes_alone_make_a_patch_and_the_step_can_be_chosen() {
    let repo = Repo::released();
    repo.passes(&["new"]);
    repo.entry("Fixed", "`timer` - stops at once");
    repo.passes(&["final"]);
    assert!(repo.read("CHANGELOG.md").contains("## [v0.1.1] - "));
    repo.passes(&["final", "major"]);
    assert!(repo.read("CHANGELOG.md").contains("## [v1.0.0] - "));
    repo.refuses(&["final", "huge"], "unknown step");
    // Another pull request was merged first.
    repo.git(&["tag", "v0.1.1"]);
    repo.passes(&["final"]);
    assert!(repo.read("Cargo.toml").contains("\"0.1.2\""));
}

#[test]
fn check_refuses_what_is_not_ready() {
    let repo = Repo::new(FIRST);
    repo.passes(&["check"]);
    let titled = repo.release_titled(&["check"], "v0.1.0 - Beta");
    assert!(!titled.status.success());
    let cases = [
        (
            "- `app` - the first",
            "- <entry>\n- `app` - the first",
            "<entry>",
        ),
        ("- `app` - the", "- The", "lines read"),
        ("### Added", "### News", "in this order"),
        (
            "### Added\n",
            "### Fixed\n- `a` - b\n\n### Added\n",
            "in this order",
        ),
        ("### Added\n- `app` - the first version\n", "", "no changes"),
        ("2026-01-02", "soon", "top heading"),
        ("v0.1.0", "v0.2.0", "Cargo.toml v0.1.0"),
        ("first", &"x".repeat(100), "over 100"),
    ];
    for (from, to, reason) in cases {
        repo.write(
            "CHANGELOG.md",
            &format!("{PREAMBLE}{}", FIRST.replacen(from, to, 1)),
        );
        repo.refuses(&["check"], reason);
    }
    repo.write("CHANGELOG.md", &format!("{PREAMBLE}{FIRST}"));
    repo.git(&["tag", "v0.0.1"]);
    repo.passes(&["check"]);
    repo.git(&["tag", "v0.0.9"]);
    repo.passes(&["check"]);
    repo.git(&["tag", "v0.3.0"]);
    repo.refuses(&["check"], "does not follow v0.3.0");
    repo.write("Cargo.lock", "name = \"block\"\nversion = \"0.0.9\"\n");
    repo.refuses(&["check"], "Cargo.lock says v0.0.9");
}

#[test]
fn check_refuses_a_description_without_the_headings_of_the_template() {
    let repo = Repo::new(FIRST);
    let template = Path::new(env!("CARGO_MANIFEST_DIR")).join(".github/pull_request_template.md");
    fs::create_dir(repo.path().join(".github")).unwrap();
    fs::copy(
        &template,
        repo.path().join(".github/pull_request_template.md"),
    )
    .unwrap();
    let check = |body: &str| {
        let out = Command::new("bash")
            .args(["scripts/release.sh", "check"])
            .env("PR_TITLE", "Goals & plans")
            .env("PR_BODY", body)
            .current_dir(repo.path())
            .output()
            .unwrap();
        (out.status.success(), String::from_utf8(out.stderr).unwrap())
    };
    let text = fs::read_to_string(template).unwrap();
    let (_, sections) = text.split_once('\n').unwrap();
    let good = format!("# v0.1.0 - Goals & plans\n{sections}");
    assert_eq!(check(&good), (true, String::new()));
    // The GitHub editor saves Windows line ends.
    assert!(check(&good.replace('\n', "\r\n")).0);
    for (body, missing) in [
        (sections.to_owned(), "# v0.1.0 - Goals & plans"),
        (text.clone(), "# v0.1.0 - Goals & plans"),
        (good.replace("v0.1.0", "v0.2.0"), "# v0.1.0 - Goals & plans"),
        (good.replace("## Danger zone\n", ""), "## Danger zone"),
        (String::new(), "# v0.1.0 - Goals & plans"),
    ] {
        let (passed, stderr) = check(&body);
        assert!(!passed, "passed without {missing}");
        assert!(stderr.contains(missing), "{stderr}");
    }
}
