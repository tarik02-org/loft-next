mod address;
mod command;
mod link;
mod login;
mod look;
mod program;
mod replace;
mod sandbox;
mod ssh;
mod update;

use std::process::ExitCode;

fn main() -> ExitCode {
    if let Some(code) = loft_sandbox::dispatch() {
        std::process::exit(code);
    }
    match command::command() {
        Ok(()) => ExitCode::SUCCESS,
        Err(problem) => {
            look::say_problem(&problem);
            ExitCode::FAILURE
        }
    }
}
