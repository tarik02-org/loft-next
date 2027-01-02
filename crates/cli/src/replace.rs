//! Puts a newer desktop app in the place of the one that started this. It outlives both: the app ends before it is
//! replaced, and the one before comes back if the new one doesn't say that it runs.

use std::ffi::OsString;
use std::path::{Path, PathBuf};
use std::process::{Child, Command, Stdio};
use std::time::{Duration, Instant};

use clap::Args;
use loft_resident::files::gone;
use loft_resident::problem::{Problem, Result};

/// The new one has started by then, also on a slow computer with a scanner that looks at each file.
const PATIENCE: Duration = Duration::from_secs(90);
const LOOKS: Duration = Duration::from_millis(200);

#[derive(Args)]
pub struct Replace {
    /// The folder of the app. On a Mac that is the app itself
    app: PathBuf,
    /// Its program, from there
    #[arg(long)]
    program: PathBuf,
    /// The new app, or on Windows its installer
    #[arg(long)]
    with: PathBuf,
    /// A folder on the same disk, where the app that is replaced is kept until the new one runs
    #[arg(long)]
    folder: PathBuf,
    /// Leave the new app open, and not only see whether it runs
    #[arg(long)]
    open: bool,
}

enum Outcome {
    Replaced,
    /// Somebody has opened the app again, and it is theirs. Nothing was changed.
    Busy,
}

pub fn replace(asks: &Replace) -> Result<()> {
    // The app holds the other end, and the system lets go of that as it ends.
    std::io::copy(&mut std::io::stdin(), &mut std::io::sink())?;
    let said = asks.folder.join("problem");
    removed(&said)?;
    match asks.replaced() {
        Ok(Outcome::Replaced | Outcome::Busy) => Ok(()),
        Err(problem) => {
            std::fs::write(&said, problem.to_string()).map_err(|error| Problem::at(&said, error))?;
            if asks.open {
                asks.start(&[])?;
            }
            Err(problem)
        }
    }
}

impl Replace {
    fn previous(&self) -> PathBuf {
        self.folder.join("previous")
    }

    fn program(&self) -> PathBuf {
        self.app.join(&self.program)
    }

    fn replaced(&self) -> Result<Outcome> {
        removed(&self.previous())?;
        let is_put = self.put();
        if !matches!(is_put, Ok(true)) {
            removed(&self.previous())?;
            return is_put.map(|_| Outcome::Busy);
        }
        self.runs()?;
        // What is left of them is no reason to go back, and goes the next time.
        let _ = removed(&self.previous());
        let _ = removed(&self.with);
        Ok(Outcome::Replaced)
    }

    /// Starts the new one, and waits until it says that it runs. If it doesn't, the one before is back.
    fn runs(&self) -> Result<()> {
        let word = self.folder.join("runs");
        removed(&word)?;
        let mut says = OsString::from(if self.open { "--updated=" } else { "--try-update=" });
        says.push(&word);
        let mut started = self.start(&[says])?;
        let until = Instant::now() + PATIENCE;
        let mut has_run = false;
        let problem = loop {
            let is_running = self.is_running(&mut started)?;
            if word.exists() {
                break None;
            }
            if has_run && !is_running {
                break Some("The new version ended as it started");
            }
            if Instant::now() > until {
                break Some("The new version didn't start in time");
            }
            has_run |= is_running;
            std::thread::sleep(LOOKS);
        };
        if let Some(words) = problem {
            self.end(&mut started)?;
            self.take_back()?;
            return Err(Problem::said(words));
        }
        // One that was only tried ends by itself.
        while !self.open && self.is_running(&mut started)? && Instant::now() < until {
            std::thread::sleep(LOOKS);
        }
        removed(&word)
    }

    /// Whole or not at all, as somebody may have opened the new one meanwhile.
    fn take_back(&self) -> Result<()> {
        let broken = self.folder.join("broken");
        removed(&broken)?;
        moved(&self.app, &broken)?;
        moved(&self.previous(), &self.app)?;
        let _ = removed(&broken);
        Ok(())
    }

    /// The app that is there, in its place.
    fn start(&self, args: &[OsString]) -> Result<Child> {
        self.starting(args)
            .stdin(Stdio::null())
            .stdout(Stdio::null())
            .stderr(Stdio::null())
            .spawn()
            .map_err(|error| Problem::at(&self.app, error))
    }
}

#[cfg(target_os = "macos")]
impl Replace {
    /// By the system, so that the app is a program of its own there, and what the person has allowed it is for it.
    fn starting(&self, args: &[OsString]) -> Command {
        let mut opening = Command::new("/usr/bin/open");
        opening.arg("-n");
        if !self.open {
            opening.args(["-g", "-j"]);
        }
        opening.arg(&self.app).arg("--args").args(args);
        opening
    }

    fn is_running(&self, _opening: &mut Child) -> Result<bool> {
        Ok(!self.running()?.is_empty())
    }

    fn end(&self, opening: &mut Child) -> Result<()> {
        // It may wait for an answer of the person, if the system asks them something.
        opening.kill()?;
        let running = self.running()?;
        if !running.is_empty() {
            Command::new("kill").arg("-9").args(running).status()?;
        }
        Ok(())
    }
}

#[cfg(not(target_os = "macos"))]
impl Replace {
    fn starting(&self, args: &[OsString]) -> Command {
        let mut starting = Command::new(self.program());
        starting.current_dir(&self.folder).args(args);
        starting
    }

    #[allow(clippy::unused_self)]
    fn is_running(&self, started: &mut Child) -> Result<bool> {
        Ok(started.try_wait()?.is_none())
    }

    #[allow(clippy::unused_self)]
    fn end(&self, started: &mut Child) -> Result<()> {
        started.kill()?;
        started.wait()?;
        Ok(())
    }
}

#[cfg(unix)]
impl Replace {
    /// The numbers of the processes of the app that is there, also of those that another person has started.
    fn running(&self) -> Result<Vec<String>> {
        let listed = Command::new("ps").args(["-A", "-o", "pid=,args="]).output()?;
        let program = self.program();
        Ok(String::from_utf8_lossy(&listed.stdout)
            .lines()
            .filter_map(|line| line.trim_start().split_once(' '))
            .filter(|(_, started)| started.trim_start().starts_with(&*program.to_string_lossy()))
            .map(|(pid, _)| pid.to_owned())
            .collect())
    }

    /// Whether the new app is in the place of the one before.
    fn put(&self) -> Result<bool> {
        // The one that has started this is gone, but the system may list it for a moment.
        let until = Instant::now() + Duration::from_secs(5);
        while !self.running()?.is_empty() {
            if Instant::now() > until {
                return Ok(false);
            }
            std::thread::sleep(LOOKS);
        }
        moved(&self.app, &self.previous())?;
        if let Err(problem) = moved(&self.with, &self.app) {
            moved(&self.previous(), &self.app)?;
            return Err(problem);
        }
        Ok(true)
    }
}

/// What the installer ends with then, by `packages/desktop/build/installer.nsh`. It has changed nothing.
#[cfg(windows)]
const APP_IS_OPEN: i32 = 32;

#[cfg(windows)]
impl Replace {
    fn put(&self) -> Result<bool> {
        copied(&self.app, &self.previous())?;
        let ended = Command::new(&self.with).args(["/S", "--updated"]).status()?;
        if ended.success() {
            return Ok(true);
        }
        if ended.code() == Some(APP_IS_OPEN) {
            return Ok(false);
        }
        self.take_back()?;
        Err(Problem::said(format!("The installer ended with {ended}")))
    }
}

#[cfg(windows)]
fn copied(from: &Path, to: &Path) -> Result<()> {
    std::fs::create_dir_all(to).map_err(|error| Problem::at(to, error))?;
    for entry in std::fs::read_dir(from).map_err(|error| Problem::at(from, error))? {
        let entry = entry?;
        let (one, other) = (entry.path(), to.join(entry.file_name()));
        if entry.file_type()?.is_dir() {
            copied(&one, &other)?;
        } else {
            std::fs::copy(&one, &other).map_err(|error| Problem::at(&one, error))?;
        }
    }
    Ok(())
}

/// Whatever it is, and also if it isn't there.
fn removed(path: &Path) -> Result<()> {
    patiently(path, || {
        gone(if path.is_dir() {
            std::fs::remove_dir_all(path)
        } else {
            std::fs::remove_file(path)
        })
    })
}

fn moved(from: &Path, to: &Path) -> Result<()> {
    patiently(to, || std::fs::rename(from, to))
}

/// On Windows, what has just ended or been written may be held for a moment, as by a scanner.
fn patiently(path: &Path, does: impl Fn() -> std::io::Result<()>) -> Result<()> {
    let until = Instant::now() + Duration::from_secs(if cfg!(windows) { 10 } else { 0 });
    loop {
        match does() {
            Ok(()) => return Ok(()),
            Err(error) if Instant::now() >= until => return Err(Problem::at(path, error)),
            Err(_) => std::thread::sleep(LOOKS),
        }
    }
}

// On a Mac only the system starts an app, and on Windows only its installer puts one in place. Both are tried with the
// real app.
#[cfg(all(test, target_os = "linux"))]
#[allow(clippy::unwrap_used)]
mod tests {
    use super::*;

    struct There {
        _folder: tempfile::TempDir,
        asks: Replace,
    }

    /// An app that is a script: it notes its version and what it was started with, and does what its part says.
    fn app(at: &Path, version: &str, does: &str) {
        std::fs::create_dir_all(at).unwrap();
        let noted = at.parent().unwrap().join("noted");
        let word = r#"word="${1#*=}""#;
        let text = format!(
            "#!/bin/sh\necho \"{version} $1\" >> {}\n{word}\n{does}\n",
            noted.display()
        );
        // Another test may start a program meanwhile, which has all files that are open here. Nobody can start one of these.
        let writing = Command::new("sh")
            .args(["-c", r#"printf %s "$1" > "$0" && chmod 755 "$0""#])
            .arg(at.join("loft"))
            .arg(text)
            .status();
        assert!(writing.unwrap().success());
    }

    fn there(new: &str, open: bool) -> There {
        let folder = tempfile::tempdir().unwrap();
        let root = folder.path();
        let asks = Replace {
            app: root.join("Loft"),
            program: "loft".into(),
            with: root.join("new"),
            folder: root.join("update"),
            open,
        };
        std::fs::create_dir(&asks.folder).unwrap();
        app(&asks.app, "one", "");
        app(&asks.with, "two", new);
        There { _folder: folder, asks }
    }

    impl There {
        fn noted(&self) -> String {
            let root = self.asks.app.parent().unwrap();
            let until = Instant::now() + Duration::from_secs(5);
            loop {
                let noted = std::fs::read_to_string(root.join("noted")).unwrap_or_default();
                if !noted.is_empty() || Instant::now() > until {
                    return noted.replace(&*root.to_string_lossy(), "");
                }
                std::thread::sleep(LOOKS);
            }
        }

        fn version(&self) -> String {
            let text = std::fs::read_to_string(self.asks.app.join("loft")).unwrap();
            text.lines().nth(1).unwrap()[6..9].to_owned()
        }
    }

    #[test]
    fn puts_the_new_app_there_once_it_says_that_it_runs() {
        let there = there(r#"sleep 0.5; touch "$word""#, false);
        assert!(matches!(there.asks.replaced().unwrap(), Outcome::Replaced));
        assert_eq!(there.version(), "two");
        assert_eq!(there.noted(), "two --try-update=/update/runs\n");
        assert_eq!(std::fs::read_dir(&there.asks.folder).unwrap().count(), 0);
    }

    #[test]
    fn takes_the_one_before_back_if_the_new_one_ends() {
        let there = there("sleep 0.5; exit 1", true);
        assert!(there.asks.replaced().is_err());
        assert_eq!(there.version(), "one");
        assert_eq!(there.noted(), "two --updated=/update/runs\n");
    }

    #[test]
    fn changes_nothing_if_somebody_has_opened_the_app_again() {
        let there = there(r#"touch "$word""#, false);
        // A script would be listed by its shell.
        std::fs::remove_file(there.asks.program()).unwrap();
        std::os::unix::fs::symlink("/bin/sleep", there.asks.program()).unwrap();
        let mut opened = Command::new(there.asks.program()).arg("30").spawn().unwrap();
        let outcome = there.asks.replaced();
        opened.kill().unwrap();
        opened.wait().unwrap();
        assert!(matches!(outcome.unwrap(), Outcome::Busy));
        assert!(there.asks.with.exists() && !there.asks.previous().exists());
    }
}
