#!/usr/bin/env bash
# Layer and naming checks for CLEAN_ARCHITECTURE.md §3–4 and CODE_STYLE.md §2.
# Same script locally (before a PR into develop) and in CI (rust-ci.yml).
# Usage: bash layer-check.sh [repo-root]
# Scans src/ and crates/*/src/ (single crate or workspace). Exit 0 clean, 1 violations, 2 usage.
#
# Each crate is checked by its kind (CLEAN_ARCHITECTURE §3):
#   server — its Cargo.toml depends on axum
#   bin    — src/main.rs or src/bin/, no axum
#   lib    — everything else (API client libraries, workspace core/repository crates)
# Test code is skipped: tests.rs, tests/ folders, and everything after a file's #[cfg(test)].
set -u
cd "${1:-.}" || exit 2
roots=$(ls -d src crates/*/src 2>/dev/null)
[ -n "$roots" ] || { echo "layer-check: no src/ or crates/*/src/ in $(pwd)" >&2; exit 2; }
IFS=$'\n'
fail=0

# report <rule> <grep output>
report() {
  [ -n "$2" ] || return 0
  printf '%s\n' "$2" | sed "s|^|$1: |"
  fail=1
}

# kind <root>: server | bin | lib
kind() {
  if grep -qsE '^[[:space:]]*axum[[:space:]]*(=|\.)' "$1/../Cargo.toml"; then echo server
  elif [ -f "$1/main.rs" ] || [ -d "$1/bin" ]; then echo bin
  else echo lib; fi
}

# scan <rule> <path regex> <in|out> <line regex> [allowed line regex] — over $files (the current crate, tests excluded).
scan() {
  local picked cut
  if [ "$3" = in ]; then picked=$(printf '%s\n' "$files" | grep -E "$2"); else picked=$(printf '%s\n' "$files" | grep -vE "$2"); fi
  [ -n "$picked" ] || return 0
  # shellcheck disable=SC2086 # file list split on newlines (IFS)
  cut=$(grep -nE -m1 '^[[:space:]]*#\[cfg\(test\)\]' $picked /dev/null)
  # shellcheck disable=SC2086
  report "$1" "$(grep -nE "$4" $picked /dev/null | grep -vE "^[^:]+:[0-9]+:[[:space:]]*//" | grep -vE "${5:-^$}" |
    awk -F: 'NR==FNR { c[$1]=$2; next } !($1 in c) || $2+0 < c[$1]+0' <(printf '%s\n' "$cut") -)"
}

for root in $roots; do
  k=$(kind "$root")
  files=$(find "$root" -name '*.rs' | grep -vE '(^|/)tests(/|\.rs$)')
  [ -n "$files" ] || continue

  # sqlx only in repository/ and db/ (any depth: src/<domain>/<sub>/repository/, crates/repository/); elsewhere only the
  # status enum's derive and #[sqlx(...)] attributes (and #[sqlx::test]). usecase, workers and domain errors use db::
  # aliases. The crate-level errors module (src/errors.rs or src/errors/) may name sqlx to classify DB errors.
  # Matches code paths (sqlx::, use sqlx) so log filters like "sqlx=warn" and prose comments are not flagged.
  # shortcut: a string literal containing "sqlx::" is still flagged; strip literals if that shows up in practice.
  scan "sqlx outside repository/db" "/(repository|db)(/|\.rs$)|^crates/repository/|^$root/errors(/|\.rs$)" out \
    '\bsqlx::|\buse[[:space:]]+sqlx\b' ':[[:space:]]*#\[(derive\(.*sqlx::Type|sqlx\(|sqlx::test)'

  case "$k" in
    server)
      # HTTP stays in handler/app/http/errors: no axum or StatusCode in usecase, repository, support.
      scan "HTTP type outside the HTTP boundary" '/(usecase|repository|support)(/|\.rs$)' in '\b(axum|StatusCode)\b'
      # integrations/ may name reqwest::StatusCode for response classification, but never axum.
      scan "axum in integrations" '/integrations/' in '\baxum\b'
      scan "reqwest outside integrations" '/integrations/' out '\breqwest\b' ;;
    bin)
      scan "reqwest outside integrations" '/integrations/' out '\breqwest\b' ;;
    lib)
      # A library is its integrations: providers sit in src/<provider>/, so reqwest may appear anywhere but support/.
      scan "reqwest in support" '/support(/|\.rs$)' in '\breqwest\b'
      # Libraries never see the web framework; the shared core/repository crates not even StatusCode.
      scan "HTTP type outside the HTTP boundary" '.' in '\baxum\b'
      scan "HTTP type outside the HTTP boundary" '^crates/(core|repository)/' in '\bStatusCode\b' ;;
  esac
done

all=$(find $roots -name '*.rs')
# Role names only: no utils/helpers/common/misc modules (shared helpers go to support/).
report "forbidden module name (use support/ or a role name)" \
  "$(find $roots \( -name utils -o -name helpers -o -name common -o -name misc \
     -o -name utils.rs -o -name helpers.rs -o -name common.rs -o -name misc.rs \))"
# shellcheck disable=SC2086
report "forbidden module name (use support/ or a role name)" \
  "$(grep -nE '^[[:space:]]*(pub(\([^)]*\))?[[:space:]]+)?mod[[:space:]]+(utils|helpers|common|misc)\b' $all /dev/null)"

# Status values reach SQL only as bind parameters (CODE_STYLE §2). Migrations live outside src/ and are not searched.
# Add the column names your repo uses for statuses.
# shellcheck disable=SC2086
report "status literal in SQL (bind the enum)" \
  "$(grep -rniE --include='*.rs' --include='*.sql' "\b(status|state|kind)[[:space:]]*(=|<>|!=|in[[:space:]]*\()[[:space:]]*'" $roots)"

[ "$fail" = 0 ] || echo "layer-check: violations above (CLEAN_ARCHITECTURE §3–4, CODE_STYLE §2)" >&2
exit "$fail"
