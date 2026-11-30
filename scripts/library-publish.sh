#!/usr/bin/env bash
# Uploads a release archive to the INTERA Integration Library and sends the
# version for review. INTERA staff then publish it (the Library signs it) in
# the hub, Integrations → the integration card → Versions.
#
# Usage:
#   scripts/library-publish.sh <archive.tar.gz> <integration-dir>
#
# <archive.tar.gz> is the release archive (manifest.yaml with the real image
# digest + dist/), <integration-dir> the folder under integrations/: its
# manifest.yaml names the integration id and version, its CHANGELOG.md section
# `## [<version>]` becomes the release notes. A `### Breaking` heading in that
# section marks the version as breaking.
#
# Environment:
#   INTERA_LIBRARY_TOKEN  developer token of the Library (required)
#   INTERA_LIBRARY_URL    admin API base, default https://library.intera-roles.com/api/v1
#
# Safe to repeat: the same archive again changes nothing, and a version that
# is already on review or published is not submitted again.
set -euo pipefail

usage() { echo "usage: $0 <archive.tar.gz> <integration-dir>" >&2; exit 2; }
[[ $# -eq 2 ]] || usage
archive=$1
dir=${2%/}
[[ -f $archive ]] || { echo "error: $archive not found" >&2; exit 2; }
[[ -f $dir/manifest.yaml ]] || { echo "error: $dir/manifest.yaml not found" >&2; exit 2; }
: "${INTERA_LIBRARY_TOKEN:?INTERA_LIBRARY_TOKEN is not set}"
url=${INTERA_LIBRARY_URL:-https://library.intera-roles.com/api/v1}
url=${url%/}

root=$(cd "$(dirname "$0")/.." && pwd)
read -r id version < <(node -e "
  const y = require('$root/node_modules/js-yaml');
  const m = y.load(require('fs').readFileSync(process.argv[1], 'utf8'), { schema: y.CORE_SCHEMA });
  process.stdout.write(String(m.id) + ' ' + String(m.version) + '\n');
" "$dir/manifest.yaml")

work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT

# The CHANGELOG section of this version, without its heading.
notes=$work/notes.md
if [[ -f $dir/CHANGELOG.md ]]; then
  awk -v v="$version" '
    index($0, "## [" v "]") == 1 { on = 1; next }
    on && /^## / { exit }
    on { print }
  ' "$dir/CHANGELOG.md" | sed -e '/./,$!d' > "$notes"
else
  : > "$notes"
fi
breaking=false
grep -qE '^### Breaking' "$notes" && breaking=true

auth=(-H "Authorization: Bearer $INTERA_LIBRARY_TOKEN")
fields=(-F "archive=@$archive;type=application/gzip" -F "version=$version" -F "breakingChanges=$breaking")
[[ -s $notes ]] && fields+=(-F "releaseNotes=<$notes")

# Prints the response body and the hint for a failed call, then stops.
fail() {
  local code=$1 hint=$2
  echo "::error::Integration Library answered $code: $hint" >&2
  cat "$work/response.json" >&2 || true
  echo >&2
  exit 1
}

echo "Uploading $id $version to $url"
code=$(curl -sS -o "$work/response.json" -w '%{http_code}' "${auth[@]}" "${fields[@]}" \
  "$url/admin/integrations/$id/versions")
case $code in
  200|201) ;;
  401) fail "$code" "the token is unknown, expired or revoked" ;;
  403) fail "$code" "the token belongs to another developer, or the developer is suspended" ;;
  404) fail "$code" "integration $id is not in the catalog yet: INTERA staff create it first" ;;
  409) fail "$code" "version $version is already in the catalog with other content: bump the version" ;;
  413) fail "$code" "the archive is larger than the catalog accepts" ;;
  *) fail "$code" "upload refused" ;;
esac

read -r status attached < <(node -e "
  const r = JSON.parse(require('fs').readFileSync(process.argv[1], 'utf8'));
  process.stdout.write(r.version.status + ' ' + r.attached + '\n');
" "$work/response.json")
echo "Uploaded: status $status, new archive attached: $attached"

if [[ $status == draft ]]; then
  code=$(curl -sS -o "$work/response.json" -w '%{http_code}' -X POST "${auth[@]}" \
    "$url/admin/integrations/$id/versions/$version/submit")
  [[ $code == 200 ]] || fail "$code" "could not send $id $version for review"
  status=under_review
fi
echo "$id $version: $status"
