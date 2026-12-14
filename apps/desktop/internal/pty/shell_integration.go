package pty

import (
	"os"
	"path/filepath"
	"slices"
	"strings"
)

const shellIntegrationMarker = ".soviff-managed"

const zshEnvScript = `# Managed by Soviff. Do not edit; directory is regenerated automatically.
typeset -g __soviff_orig_zdotdir="${SOVIFF_ORIG_ZDOTDIR:-}"
typeset -g __soviff_integration_dir="${ZDOTDIR:-}"
if [[ -n "$__soviff_orig_zdotdir" && ! -f "$__soviff_orig_zdotdir/.soviff-managed" && -d "$__soviff_orig_zdotdir" ]]; then
  builtin export ZDOTDIR="$__soviff_orig_zdotdir"
else
  builtin unset ZDOTDIR
fi
builtin unset SOVIFF_ORIG_ZDOTDIR

if [[ -f "${ZDOTDIR:-$HOME}/.zshenv" ]]; then
  builtin source "${ZDOTDIR:-$HOME}/.zshenv"
fi

if [[ -o interactive ]]; then
  __soviff_urlencode_pwd() {
    builtin emulate -L zsh
    builtin local str="$PWD" out="" i ch hex
    for (( i = 1; i <= ${#str}; i++ )); do
      ch="${str[i]}"
      case "$ch" in
        [a-zA-Z0-9._~/-]) out+="$ch" ;;
        *)
          builtin printf -v hex '%%%02X' "'$ch"
          out+="$hex"
          ;;
      esac
    done
    builtin printf '%s' "$out"
  }

  __soviff_osc7() {
    builtin printf '\033]7;file://%s%s\007' "${HOST:-localhost}" "$(__soviff_urlencode_pwd)"
  }

  typeset -gi __soviff_prompt_seen=0
  typeset -gi __soviff_in_cmd=0

  __soviff_precmd() {
    builtin local last_status=$?
    if (( __soviff_in_cmd )); then
      builtin printf '\033]133;D;%d\007' "$last_status"
      __soviff_in_cmd=0
    elif (( __soviff_prompt_seen )); then
      builtin printf '\033]133;D\007'
    fi
    __soviff_prompt_seen=1
    __soviff_osc7
    builtin printf '\033]133;A\007'
  }

  __soviff_preexec() {
    __soviff_in_cmd=1
    builtin printf '\033]133;C\007'
  }

  if [[ -z "${__soviff_hooks_installed:-}" ]]; then
    typeset -g __soviff_hooks_installed=1
    builtin autoload -Uz add-zsh-hook 2>/dev/null && {
      add-zsh-hook precmd __soviff_precmd
      add-zsh-hook preexec __soviff_preexec
    }
  fi
fi
`

const zshProfileScript = `if [[ -f "${ZDOTDIR:-$HOME}/.zprofile" ]]; then builtin source "${ZDOTDIR:-$HOME}/.zprofile"; fi
`

const zshRcScript = `if [[ -f "${ZDOTDIR:-$HOME}/.zshrc" ]]; then builtin source "${ZDOTDIR:-$HOME}/.zshrc"; fi
`

const zshLoginScript = `if [[ -f "${ZDOTDIR:-$HOME}/.zlogin" ]]; then builtin source "${ZDOTDIR:-$HOME}/.zlogin"; fi
`

const fishIntegrationScript = `# Managed by Soviff. Do not edit; directory is regenerated automatically.
if status --is-interactive; and not set -q __soviff_fish_hooks_installed
    set -g __soviff_fish_hooks_installed 1
    set -g __soviff_fish_in_cmd 0

    function __soviff_emit_osc7
        set -l encoded (string escape --style=url -- $PWD)
        printf '\033]7;file://%s%s\007' (hostname) $encoded
    end

    function __soviff_fish_prompt --on-event fish_prompt
        set -l last_status $status
        if test "$__soviff_fish_in_cmd" = 1
            printf '\033]133;D;%d\007' $last_status
            set -g __soviff_fish_in_cmd 0
        end
        __soviff_emit_osc7
        printf '\033]133;A\007'
    end

    function __soviff_fish_preexec --on-event fish_preexec
        set -g __soviff_fish_in_cmd 1
        printf '\033]133;C\007'
    end
end
`

const bashIntegrationScript = `# Managed by Soviff. Do not edit; directory is regenerated automatically.
if [ -f /etc/profile ]; then . /etc/profile; fi
if [ -f "$HOME/.bash_profile" ]; then
  . "$HOME/.bash_profile"
elif [ -f "$HOME/.bash_login" ]; then
  . "$HOME/.bash_login"
elif [ -f "$HOME/.profile" ]; then
  . "$HOME/.profile"
fi
if [ -f "$HOME/.bashrc" ]; then . "$HOME/.bashrc"; fi

if [ -z "${__soviff_bash_hooks_installed:-}" ]; then
  __soviff_bash_hooks_installed=1
  __soviff_bash_in_cmd=0

  __soviff_bash_precmd() {
    local last_status=$?
    if [ "$__soviff_bash_in_cmd" = "1" ]; then
      printf '\033]133;D;%d\007' "$last_status"
      __soviff_bash_in_cmd=0
    fi
    printf '\033]7;file://%s%s\007' "${HOSTNAME:-localhost}" "$PWD"
    printf '\033]133;A\007'
  }

  __soviff_bash_preexec() {
    [ "$BASH_COMMAND" = "$PROMPT_COMMAND" ] && return
    [ "$__soviff_bash_in_cmd" = "1" ] && return
    __soviff_bash_in_cmd=1
    printf '\033]133;C\007'
  }

  trap '__soviff_bash_preexec' DEBUG
  if [ -n "${PROMPT_COMMAND:-}" ]; then
    PROMPT_COMMAND="__soviff_bash_precmd;${PROMPT_COMMAND}"
  else
    PROMPT_COMMAND="__soviff_bash_precmd"
  fi
fi
`

func ensureShellIntegrationDir(stateDir string) (string, error) {
	if stateDir == "" {
		return "", nil
	}
	root := filepath.Join(stateDir, "ptyd", "shell-integration")
	zshDir := filepath.Join(root, "zsh")
	fishDir := filepath.Join(root, "fish-xdg-data", "fish", "vendor_conf.d")
	bashDir := filepath.Join(root, "bash")
	for _, dir := range []string{zshDir, fishDir, bashDir} {
		if err := os.MkdirAll(dir, 0700); err != nil {
			return "", err
		}
	}
	files := map[string]string{
		filepath.Join(zshDir, shellIntegrationMarker):           "1\n",
		filepath.Join(zshDir, ".zshenv"):                        zshEnvScript,
		filepath.Join(zshDir, ".zprofile"):                      zshProfileScript,
		filepath.Join(zshDir, ".zshrc"):                         zshRcScript,
		filepath.Join(zshDir, ".zlogin"):                        zshLoginScript,
		filepath.Join(fishDir, "soviff-shell-integration.fish"): fishIntegrationScript,
		filepath.Join(bashDir, "init.sh"):                       bashIntegrationScript,
	}
	for path, content := range files {
		if err := os.WriteFile(path, []byte(content), 0600); err != nil {
			return "", err
		}
	}
	return root, nil
}

func hasNoConfigFlag(shell string, args []string) bool {
	switch shell {
	case "zsh":
		for _, a := range args {
			if a == "-f" || a == "--no-rcs" || a == "--norcs" {
				return true
			}
		}
	case "fish":
		for _, a := range args {
			if a == "-N" || a == "--no-config" {
				return true
			}
		}
	case "bash":
		for _, a := range args {
			if a == "--norc" || a == "--noprofile" || a == "--rcfile" {
				return true
			}
		}
	}
	return false
}

func shellIntegrationSetup(stateDir, shell string, args []string) (extraEnv []string, nextArgs []string) {
	if stateDir == "" {
		return nil, args
	}
	base := filepath.Base(shell)
	if !slices.Contains([]string{"zsh", "fish", "bash"}, base) || hasNoConfigFlag(base, args) {
		return nil, args
	}
	root, err := ensureShellIntegrationDir(stateDir)
	if err != nil || root == "" {
		return nil, args
	}
	switch base {
	case "zsh":
		zshDir := filepath.Join(root, "zsh")
		env := []string{"ZDOTDIR=" + zshDir}
		if orig := os.Getenv("ZDOTDIR"); orig != "" {
			if _, err := os.Stat(filepath.Join(orig, shellIntegrationMarker)); err != nil {
				env = append(env, "SOVIFF_ORIG_ZDOTDIR="+orig)
			}
		}
		return env, args
	case "fish":
		fishData := filepath.Join(root, "fish-xdg-data")
		if strings.Contains(fishData, ":") {
			return nil, args
		}
		xdg := os.Getenv("XDG_DATA_DIRS")
		if xdg == "" {
			xdg = "/usr/local/share:/usr/share"
		}
		return []string{"XDG_DATA_DIRS=" + fishData + ":" + xdg}, args
	case "bash":
		// Only wrap default login bash invocation to avoid colliding with custom user args.
		if len(args) == 0 || (len(args) == 1 && args[0] == "-l") {
			return nil, []string{"--rcfile", filepath.Join(root, "bash", "init.sh"), "-i"}
		}
		return nil, args
	}
	return nil, args
}
