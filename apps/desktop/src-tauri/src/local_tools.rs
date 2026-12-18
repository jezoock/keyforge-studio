use serde::Serialize;
use std::path::Path;
use std::process::Command;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct LocalToolExecResult {
    pub ok: bool,
    pub tool: String,
    pub exit_code: Option<i32>,
    pub stdout: String,
    pub stderr: String,
    pub output_path: Option<String>,
}

impl LocalToolExecResult {
    pub fn failure(tool: impl Into<String>, stderr: impl Into<String>) -> Self {
        Self {
            ok: false,
            tool: tool.into(),
            exit_code: None,
            stdout: String::new(),
            stderr: stderr.into(),
            output_path: None,
        }
    }
}

fn run_binary(
    tool: &str,
    binary_path: &Path,
    args: &[&str],
    output_path: Option<&str>,
) -> LocalToolExecResult {
    let output = match Command::new(binary_path).args(args).output() {
        Ok(out) => out,
        Err(err) => {
            return LocalToolExecResult::failure(
                tool,
                format!("Failed to execute \"{}\" ({}): {err}", tool, binary_path.display()),
            );
        }
    };

    let stdout = String::from_utf8_lossy(&output.stdout).into_owned();
    let stderr = String::from_utf8_lossy(&output.stderr).into_owned();
    let ok = output.status.success();

    LocalToolExecResult {
        ok,
        tool: tool.to_string(),
        exit_code: output.status.code(),
        stdout,
        stderr,
        output_path: if ok {
            output_path.map(str::to_string)
        } else {
            None
        },
    }
}

pub fn exec_kicad_erc(
    kicad_cli_path: &Path,
    schematic_path: &str,
    output_json_path: &str,
) -> LocalToolExecResult {
    let args = [
        "sch",
        "erc",
        "--format",
        "json",
        "-o",
        output_json_path,
        schematic_path,
    ];
    run_binary("kicad-cli", kicad_cli_path, &args, Some(output_json_path))
}

pub fn exec_kicad_drc(
    kicad_cli_path: &Path,
    pcb_path: &str,
    output_json_path: &str,
) -> LocalToolExecResult {
    let args = [
        "pcb",
        "drc",
        "--format",
        "json",
        "--refill-zones",
        "-o",
        output_json_path,
        pcb_path,
    ];
    run_binary("kicad-cli", kicad_cli_path, &args, Some(output_json_path))
}

pub fn exec_kicad_gerbers(
    kicad_cli_path: &Path,
    pcb_path: &str,
    output_dir: &str,
) -> LocalToolExecResult {
    let gerber_args = ["pcb", "export", "gerbers", "-o", output_dir, pcb_path];
    let gerber_res = run_binary("kicad-cli", kicad_cli_path, &gerber_args, Some(output_dir));
    if !gerber_res.ok {
        return gerber_res;
    }

    let drill_args = [
        "pcb",
        "export",
        "drill",
        "-o",
        output_dir,
        "--format",
        "excellon",
        "--excellon-units",
        "mm",
        pcb_path,
    ];
    let drill_res = run_binary("kicad-cli", kicad_cli_path, &drill_args, Some(output_dir));

    let combined_stdout = [gerber_res.stdout.trim_end(), drill_res.stdout.trim_end()]
        .into_iter()
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("\n");
    let combined_stderr = [gerber_res.stderr.trim_end(), drill_res.stderr.trim_end()]
        .into_iter()
        .filter(|s| !s.is_empty())
        .collect::<Vec<_>>()
        .join("\n");

    LocalToolExecResult {
        ok: drill_res.ok,
        tool: "kicad-cli".to_string(),
        exit_code: drill_res.exit_code,
        stdout: combined_stdout,
        stderr: combined_stderr,
        output_path: if drill_res.ok {
            Some(output_dir.to_string())
        } else {
            None
        },
    }
}

pub fn resolve_autorouter_args<'a>(
    engine: &str,
    dsn_path: &'a str,
    ses_path: &'a str,
) -> Result<Vec<&'a str>, String> {
    match engine {
        "fastroute" => Ok(vec![dsn_path, ses_path]),
        "freerouting" => Ok(vec!["-de", dsn_path, "-do", ses_path]),
        other => Err(format!(
            "Unsupported autorouter engine \"{other}\". Expected \"fastroute\" or \"freerouting\"."
        )),
    }
}

pub fn exec_autorouter(
    engine: &str,
    binary_path: &Path,
    dsn_path: &str,
    ses_path: &str,
) -> LocalToolExecResult {
    let args = match resolve_autorouter_args(engine, dsn_path, ses_path) {
        Ok(a) => a,
        Err(msg) => return LocalToolExecResult::failure(engine, msg),
    };
    run_binary(engine, binary_path, &args, Some(ses_path))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;
    use std::path::PathBuf;
    use std::time::{SystemTime, UNIX_EPOCH};

    fn make_temp_dir(label: &str) -> PathBuf {
        let nanos = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .expect("system clock before unix epoch")
            .as_nanos();
        let dir = std::env::temp_dir().join(format!("keyforge_tools_{label}_{nanos}"));
        fs::create_dir_all(&dir).expect("create temp dir");
        dir
    }

    #[cfg(unix)]
    fn write_mock_script(dir: &Path, name: &str, body: &str) -> PathBuf {
        use std::os::unix::fs::PermissionsExt;
        let script_path = dir.join(name);
        fs::write(&script_path, format!("#!/bin/sh\n{body}\n")).expect("write mock script");
        let mut perms = fs::metadata(&script_path).expect("metadata").permissions();
        perms.set_mode(0o755);
        fs::set_permissions(&script_path, perms).expect("chmod mock script");
        script_path
    }

    #[test]
    fn missing_binary_returns_clean_failure() {
        let missing = Path::new("/nonexistent/keyforge/kicad-cli");
        let res = exec_kicad_erc(missing, "board.kicad_sch", "erc.json");
        assert!(!res.ok);
        assert_eq!(res.tool, "kicad-cli");
        assert_eq!(res.exit_code, None);
        assert_eq!(res.output_path, None);
        assert!(res.stderr.contains("Failed to execute"));
    }

    #[test]
    fn unsupported_autorouter_is_rejected_without_execution() {
        let res = exec_autorouter("sh", Path::new("/bin/sh"), "a.dsn", "a.ses");
        assert!(!res.ok);
        assert_eq!(res.tool, "sh");
        assert_eq!(res.exit_code, None);
        assert!(res.stderr.contains("Unsupported autorouter engine"));
    }

    #[test]
    fn resolve_autorouter_args_maps_only_allowed_engines() {
        assert_eq!(
            resolve_autorouter_args("fastroute", "in.dsn", "out.ses").expect("fastroute"),
            vec!["in.dsn", "out.ses"]
        );
        assert_eq!(
            resolve_autorouter_args("freerouting", "in.dsn", "out.ses").expect("freerouting"),
            vec!["-de", "in.dsn", "-do", "out.ses"]
        );
        assert!(resolve_autorouter_args("arbitrary-cmd", "in.dsn", "out.ses").is_err());
    }

    #[cfg(unix)]
    #[test]
    fn mock_kicad_erc_drc_and_gerbers_capture_exact_args_and_output() {
        let dir = make_temp_dir("mock_kicad");
        let mock = write_mock_script(
            &dir,
            "kicad-cli",
            "printf 'ARGS:%s\\n' \"$*\"\necho 'warn:sample' >&2",
        );

        let erc = exec_kicad_erc(&mock, "/tmp/a.kicad_sch", "/tmp/erc.json");
        assert!(erc.ok);
        assert_eq!(erc.exit_code, Some(0));
        assert_eq!(erc.output_path.as_deref(), Some("/tmp/erc.json"));
        assert!(erc
            .stdout
            .contains("ARGS:sch erc --format json -o /tmp/erc.json /tmp/a.kicad_sch"));
        assert!(erc.stderr.contains("warn:sample"));

        let drc = exec_kicad_drc(&mock, "/tmp/a.kicad_pcb", "/tmp/drc.json");
        assert!(drc.ok);
        assert_eq!(drc.output_path.as_deref(), Some("/tmp/drc.json"));
        assert!(drc
            .stdout
            .contains("ARGS:pcb drc --format json --refill-zones -o /tmp/drc.json /tmp/a.kicad_pcb"));

        let gerbers = exec_kicad_gerbers(&mock, "/tmp/a.kicad_pcb", "/tmp/gerbers");
        assert!(gerbers.ok);
        assert_eq!(gerbers.output_path.as_deref(), Some("/tmp/gerbers"));
        assert!(gerbers
            .stdout
            .contains("ARGS:pcb export gerbers -o /tmp/gerbers /tmp/a.kicad_pcb"));
        assert!(gerbers
            .stdout
            .contains("ARGS:pcb export drill -o /tmp/gerbers --format excellon --excellon-units mm /tmp/a.kicad_pcb"));

        fs::remove_dir_all(&dir).ok();
    }

    #[cfg(unix)]
    #[test]
    fn mock_autorouters_and_nonzero_exit_code_work_cleanly() {
        let dir = make_temp_dir("mock_router");
        let mock = write_mock_script(&dir, "router", "printf 'ROUTER_ARGS:%s\\n' \"$*\"");
        let failing = write_mock_script(&dir, "fail-cli", "echo 'boom' >&2\nexit 42");

        let fr = exec_autorouter("fastroute", &mock, "board.dsn", "board.ses");
        assert!(fr.ok);
        assert_eq!(fr.output_path.as_deref(), Some("board.ses"));
        assert!(fr.stdout.contains("ROUTER_ARGS:board.dsn board.ses"));

        let freer = exec_autorouter("freerouting", &mock, "board.dsn", "board.ses");
        assert!(freer.ok);
        assert_eq!(freer.output_path.as_deref(), Some("board.ses"));
        assert!(freer.stdout.contains("ROUTER_ARGS:-de board.dsn -do board.ses"));

        let fail_res = exec_kicad_drc(&failing, "board.kicad_pcb", "drc.json");
        assert!(!fail_res.ok);
        assert_eq!(fail_res.exit_code, Some(42));
        assert_eq!(fail_res.output_path, None);
        assert!(fail_res.stderr.contains("boom"));

        fs::remove_dir_all(&dir).ok();
    }
}
