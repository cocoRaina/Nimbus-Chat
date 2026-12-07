#!/bin/bash
set -euo pipefail
umask 077

root=/opt/nimbus-codex
workspace=/var/lib/nimbus-codex/workspace
destination=$workspace/Nimbus-Chat
repository=https://github.com/cocoRaina/Nimbus-Chat.git
export GIT_CONFIG_NOSYSTEM=1 GIT_CONFIG_GLOBAL=/dev/null GIT_TERMINAL_PROMPT=0

exec 9>"$root/source-sync.lock"
flock -n 9 || exit 0

remote_ref=$(git ls-remote --exit-code "$repository" refs/heads/main)
read -r commit ref <<< "$remote_ref"
[[ $commit =~ ^[0-9a-f]{40}$ && $ref = refs/heads/main ]]
current=
if [[ -f $destination/SNAPSHOT.txt ]]; then
  current=$(sed -n 's/^Commit: //p' "$destination/SNAPSHOT.txt")
fi
if [[ $current = "$commit" ]]; then
  printf 'Nimbus source snapshot already at %.12s\n' "$commit"
  exit 0
fi

stage=$(mktemp -d "$root/source-sync-XXXXXXXX")
trap 'rm -rf -- "$stage"' EXIT
git clone --quiet --no-checkout --depth=1 --no-tags --branch main "$repository" "$stage/repo"
[[ $(git -C "$stage/repo" rev-parse HEAD) = "$commit" ]] || {
  echo 'GitHub main advanced during synchronization; keeping the current snapshot.' >&2
  exit 1
}

git -C "$stage/repo" ls-tree -r "$commit" -- src tests docs > "$stage/tree"
if grep -qE '^(120000|160000) ' "$stage/tree" ||
   grep -qiE '([[:blank:]]|/)([.]env([.]|$)|id_rsa|id_ed25519|auth[.]json)|[.](pem|key)$' "$stage/tree"; then
  echo 'A source entry is outside the allowed snapshot policy.' >&2
  exit 1
fi

snapshot=$stage/snapshot
install -d -m 0755 "$snapshot"
git -C "$stage/repo" archive --format=tar -o "$stage/source.tar" "$commit" src tests docs
(umask 022; tar -xf "$stage/source.tar" -C "$snapshot" --no-same-owner --no-same-permissions)
printf 'Repository: cocoRaina/Nimbus-Chat\nBranch: main\nCommit: %s\nScope: src, tests, docs\n' "$commit" > "$snapshot/SNAPSHOT.txt"
chmod 0644 "$snapshot/SNAPSHOT.txt"
test -f "$snapshot/src/pages/StudioPage.tsx"
[[ $(stat -c '%d' "$workspace") = "$(stat -c '%d' "$snapshot")" ]]

if [[ -e $destination ]]; then
  [[ -d $destination && ! -L $destination && $(stat -c '%u' "$destination") = 0 ]]
  python3 - "$snapshot" "$destination" <<'PYTHON'
import ctypes
import os
import sys

libc = ctypes.CDLL(None, use_errno=True)
rename = libc.renameat2
rename.argtypes = (ctypes.c_int, ctypes.c_char_p, ctypes.c_int, ctypes.c_char_p, ctypes.c_uint)
rename.restype = ctypes.c_int
if rename(-100, os.fsencode(sys.argv[1]), -100, os.fsencode(sys.argv[2]), 2) != 0:
    error = ctypes.get_errno()
    raise OSError(error, os.strerror(error))
PYTHON
else
  mv -T -n "$snapshot" "$destination"
  [[ ! -e $snapshot ]]
fi
printf 'Nimbus source snapshot updated to %.12s\n' "$commit"
