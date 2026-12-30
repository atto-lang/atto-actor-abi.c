#!/bin/sh
# Run from the ABI checkout. The pinned reference package is a test dependency.
set -eu
root=$1
guest=$2
ref=$root/verification/theatre-raft-reference
src=$PWD/tests/counter
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cp -R "$ref" "$tmp/reference"
cp "$src/abi_handoff_test.go" "$tmp/reference/"
(
  cd "$tmp/reference"
  go version
  go mod verify
  go test -mod=readonly -race -c -o "$tmp/voters.test" .
)
for backend in file sqlite; do
  export ATTO_ABI_TRACE="$tmp/$backend"
  mkdir "$ATTO_ABI_TRACE"
  cp "$guest" "$ATTO_ABI_TRACE/ledger.wasm"
  node "$src/theatre.mjs" "$ATTO_ABI_TRACE" plan
  if [ "$backend" = sqlite ]; then export ATTO_RAFT_SQLITE=1; else unset ATTO_RAFT_SQLITE; fi
  (cd "$tmp/reference"; "$tmp/voters.test" -test.timeout=180s -test.v -test.run='^TestActorABIHandoff$')
  node "$src/theatre.mjs" "$ATTO_ABI_TRACE" committed
done
