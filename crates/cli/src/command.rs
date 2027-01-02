//! What a person types.

use std::io::{ErrorKind, Write};

use clap::{Args, CommandFactory, Parser, Subcommand};
use clap_complete::{Shell, generate};
use loft_resident::licenses::for_people;
use loft_resident::problem::Result;
use serde::Serialize;

use crate::link;
use crate::link::control::Answer;
use crate::login;
use crate::look::{HELP, Look};
use crate::program::{Program, VERSION};
use crate::replace::{Replace, replace};
use crate::sandbox;
use crate::ssh;
use crate::update;

/// Use your Loft from this computer.
#[derive(Parser)]
#[command(
    name = "loft",
    version = VERSION,
    styles = HELP,
    arg_required_else_help = true,
    disable_help_subcommand = true
)]
struct Line {
    #[command(subcommand)]
    what: What,
}

#[derive(Subcommand)]
enum What {
    /// Sign in to your Loft from this computer
    Login(login::command::Login),
    /// Sign out, here and in Loft
    Logout,
    /// Show who is signed in, and the status of Loft Link
    Status(Status),
    /// Open a shell in one of your environments, or run a command there
    Ssh(ssh::command::Ssh),
    /// Loft Link: let your agents work on this computer, in the folders you choose
    #[command(subcommand, arg_required_else_help = true, disable_help_subcommand = true)]
    Link(link::command::What),
    /// Run a command inside the OS sandbox, for Loft on this computer
    #[command(
        hide = true,
        subcommand,
        arg_required_else_help = true,
        disable_help_subcommand = true
    )]
    Sandbox(sandbox::What),
    /// Put a newer desktop app in place of the one that asks
    #[command(hide = true)]
    ReplaceApp(Replace),
    /// Update this program from your Loft
    Update(update::Update),
    /// Print the completion script for a shell
    Completions { shell: Shell },
    /// Show the licenses of the software in this program
    Licenses,
}

#[derive(Args)]
struct Status {
    /// Print a line of JSON, for programs
    #[arg(long)]
    json: bool,
}

pub fn run_to_end<A>(doing: impl Future<Output = Result<A>>) -> Result<A> {
    tokio::runtime::Builder::new_current_thread()
        .enable_all()
        .build()?
        .block_on(doing)
}

pub fn command() -> Result<()> {
    // Before it is known what is asked: a program is told of a wrong word in the form that it reads.
    let is_json = std::env::args_os().any(|one| one == "--json");
    let line = match Line::try_parse() {
        Ok(line) => line,
        Err(error) if is_json && error.use_stderr() => {
            return say_to_program(&Answer::Problem {
                words: error.to_string(),
            });
        }
        Err(error) => error.exit(),
    };
    let done = match line.what {
        What::Login(asks) => run_to_end(login::command::login(asks)),
        What::Logout => run_to_end(login::command::logout()),
        What::Status(Status { json }) => run_to_end(status(json)),
        What::Ssh(asks) => run_to_end(ssh::command::done_as_asked(asks)),
        What::Link(what) => link::command::done_as_asked(what),
        What::Sandbox(what) => sandbox::done_as_asked(what),
        What::Update(asks) => run_to_end(update::update(asks)),
        What::ReplaceApp(asks) => replace(&asks),
        What::Licenses => for_people(include_str!("../THIRD_PARTY_NOTICES.json")).and_then(|text| print(&text)),
        What::Completions { shell } => {
            let mut all = Vec::new();
            generate(shell, &mut shown(), "loft", &mut all);
            print(&String::from_utf8_lossy(&all))
        }
    };
    match done {
        Err(problem) if is_json => say_to_program(&Answer::Problem {
            words: problem.to_string(),
        }),
        done => done,
    }
}

#[derive(Serialize)]
struct Standing {
    login: Option<login::command::Shown>,
    link: Answer,
}

/// One of the two says nothing of the other: each is told, also where the other one cannot be read.
async fn status(is_json: bool) -> Result<()> {
    let program = Program::find()?;
    let look = Look::of_output();
    let (login, signed) = login::command::standing(&program, look).await?;
    let (link, links) = link::command::standing(program, look).await.unwrap_or_else(|problem| {
        let words = problem.to_string();
        let shown = look.problem(&words);
        (Answer::Problem { words }, shown)
    });
    if is_json {
        say_to_program(&Standing { login, link })
    } else {
        print(&format!("{signed}\n\n{links}"))
    }
}

/// Without the commands that no person calls, which are all behind another one.
fn shown() -> clap::Command {
    let all = Line::command();
    let of_people = |name: &'static str| {
        let known = all.find_subcommand(name).cloned().unwrap_or_default();
        clap::Command::new(name)
            .about(known.get_about().cloned().unwrap_or_default())
            .args(known.get_arguments())
            .subcommands(known.get_subcommands().filter(|one| !one.is_hide_set()))
    };
    let having = ["link", "ssh"];
    let others = all
        .get_subcommands()
        .filter(|one| !one.is_hide_set() && !having.contains(&one.get_name()));
    clap::Command::new("loft")
        .version(VERSION)
        .subcommands(others)
        .subcommands(having.map(of_people))
}

/// Whoever reads it may have gone away already, as `head` does.
pub fn print(text: &str) -> Result<()> {
    match writeln!(anstream::stdout(), "{text}") {
        Err(error) if error.kind() != ErrorKind::BrokenPipe => Err(error.into()),
        _ => Ok(()),
    }
}

/// Something that was asked for is done.
pub fn print_done(text: &str) -> Result<()> {
    print(&Look::of_output().done(text))
}

/// A line of JSON.
pub fn say_to_program(answer: &impl serde::Serialize) -> Result<()> {
    print(&serde_json::to_string(answer)?)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn has_a_command_line_that_holds_together() {
        Line::command().debug_assert();
    }

    #[test]
    fn takes_an_option_only_where_it_means_something() {
        let is_taken = |words: &str| Line::try_parse_from(words.split(' ')).is_ok();
        for words in [
            "loft link allow ~/work --read",
            "loft link allow github.com --yes",
            "loft link connect a.com --name me --no-service",
            r#"loft link connect a.com --rules {"folders":[],"network":"off","sites":[]} --invitation k3ep --json"#,
            r#"loft link rules --rules {"folders":[],"network":"off","sites":[]} --yes --json"#,
            "loft link connect http://nas:4400 --without-https",
            "loft link way http://nas:4400 --json",
            "loft link network list",
            "loft link remove --json",
            "loft login a.com",
            "loft login http://nas:4400 --code --pin k3ep",
            "loft login http://nas:4400 --without-https",
            "loft logout",
            "loft status --json",
            "loft update",
            "loft update --check",
            "loft ssh",
            "loft ssh nimbus",
            "loft ssh nimbus -- ls -la",
            "loft ssh setup --remove",
            "loft ssh setup --config ~/.ssh/config.d/50-loft",
            "loft ssh setup --remove --config ~/.ssh/config.d/50-loft",
            "loft sandbox check",
            "loft sandbox run --read-only --write /tmp/work --read /home/kim --deny /home/kim/.ssh -- true",
            "loft sandbox run --home-secrets --cwd /tmp/work -- bash -c echo",
        ] {
            assert!(is_taken(words), "{words}");
        }
        for words in [
            "loft link",
            "loft connect a.com",
            "loft link deny ~/work --read",
            "loft link stop --yes",
            "loft link pause --json",
            "loft link connect a.com --no-service --json",
            r#"loft link rules --rules {"folders":[],"network":"off","sites":[]}"#,
            "loft link rules --rules {} --json",
            "loft link rules --json",
            "loft link network some",
            "loft link connect",
            "loft login",
            "loft update a.com",
            "loft logout a.com",
            "loft ssh nimbus --remove",
            "loft sandbox",
            "loft sandbox run",
        ] {
            assert!(!is_taken(words), "{words}");
        }
    }

    #[test]
    fn completes_no_command_that_is_for_programs() {
        let shown = shown();
        let link = shown.find_subcommand("link").unwrap();
        assert!(
            link.find_subcommand("allow")
                .is_some_and(|allow| allow.get_arguments().any(|one| one.get_id() == "read"))
        );
        assert!(link.find_subcommand("door").is_none());
        let ssh = shown.find_subcommand("ssh").unwrap();
        assert!(ssh.find_subcommand("setup").is_some() && ssh.find_subcommand("serve").is_none());
        assert!(shown.find_subcommand("sandbox").is_none());
    }
}
