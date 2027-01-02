#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
if [ "${ATTO_REQUIRE_EIGHT_GUESTS:-}" = 1 ]; then
  : "${ATTO_GRAAL_ROOT:?absolute path to atto-source.graal}"
  test -x "${ATTO_NET_COMPILER:?absolute path to the .NET compiler}"
  export ATTO_REQUIRE_SEVEN_GUESTS=1
fi
if [ "${ATTO_REQUIRE_SEVEN_GUESTS:-}" = 1 ]; then
  export ATTO_REQUIRE_FIVE_GUESTS=1
  export ATTO_NATIVE_PAIR=1
fi
if [ "${ATTO_NATIVE_PAIR:-}" = 1 ] || [ "${ATTO_FORGE_ONLY:-}" = 1 ]; then
  [ "$#" = 3 ] || [ "$#" = 4 ] || exit 2
  test -x "${FORGE_SCALAR:?absolute Forge compiler path}"
  if [ "${ATTO_NATIVE_PAIR:-}" = 1 ]; then
    test -x "${ATTO_CRANELIFT_COMPILER:?absolute Cranelift compiler path}"
  fi
fi
if [ "${ATTO_REQUIRE_FIVE_GUESTS:-}" = 1 ]; then
  [ "$#" = 4 ] && [ -f "${ATTO_NET_WORKER:-}" ] && [ -x "$ATTO_NET_WORKER" ] || {
    echo "Five guests require four checkouts and an executable ATTO_NET_WORKER" >&2
    exit 2
  }
fi
d=$(mktemp -d)
trap 'rm -rf "$d"' EXIT
${CC:-cc} -std=c17 -O2 -Wall -Wextra -Werror -pedantic -Iinclude tests/counter/gate.c src/actor_abi.c -o "$d/gate"
node tests/counter/wal.mjs "$d" "${1:?absolute path to atto-source.js}"
if [ "$#" = 1 ]; then exit 0; fi
[ "$#" = 3 ] || [ "$#" = 4 ] || exit 2
src=$PWD/tests/counter
cd "$d"
${CXX:-c++} -std=c++20 -I"$2/src/main/cpp/oreslang/backend" "$src/emit.cpp" -o emit
./emit "$src/Broker.atto" "$src/BrokerSchema.atto"
if command -v clang >/dev/null; then
  clang -c codec.ll transition.ll
else
  python3 "$src/llvm-object.py"
fi
${CC:-cc} -std=c17 "$src/restore.c" codec.o transition.o -o restore
./restore <snapshot
sh "$src/build-jvm.sh" "$3" java
if [ -n "${ATTO_GRAAL_ROOT:-}" ]; then
  sh "$src/build-jvm.sh" "$ATTO_GRAAL_ROOT" graal
fi
java -cp . Restore <snapshot
node "$src/verify-java.mjs"
${CC:-cc} -std=c17 -Wall -Wextra -Werror "$src/native-turn.c" codec.o transition.o -o native-turn
if [ -n "${ATTO_NET_WORKER:-}" ]; then
  test -x "$ATTO_NET_WORKER"
  cp "$ATTO_NET_WORKER" "$d/net-turn"
fi
if [ "${ATTO_NATIVE_PAIR:-}" = 1 ] || [ "${ATTO_FORGE_ONLY:-}" = 1 ]; then
  if [ "${ATTO_NATIVE_PAIR:-}" = 1 ]; then
    sh "$src/build-native.sh" "$FORGE_SCALAR" "$ATTO_CRANELIFT_COMPILER"
    if [ "${ATTO_REQUIRE_SEVEN_GUESTS:-}" != 1 ]; then
      node "$src/parity.mjs" "$1" jvm
    fi
  else
    sh "$src/build-native.sh" "$FORGE_SCALAR"
    if [ "$#" = 3 ]; then
      profile=forge
      if [ -n "${ATTO_GRAAL_ROOT:-}" ]; then profile=split; fi
      if [ "$profile" = split ]; then
        node "$src/denials.mjs" "$1" llvm java graal forge
      else
        node "$src/denials.mjs" "$1" llvm java forge
      fi
      node "$src/parity.mjs" "$1" "$profile"
    fi
  fi
fi
if [ "$#" = 4 ]; then
  cargo build --manifest-path "$4/Cargo.toml" --offline --locked --bin attoc --target-dir "$d/rust"
  "$d/rust/debug/attoc" --durable-counter-actor-v1 "$src/Broker.atto" -o "$d/counter.wasm"
  "$d/rust/debug/attoc" --durable-scalar-v1 "$src/Ledger.atto" -o "$d/ledger.wasm"
  cp "$src/wasm-turn.mjs" "$d/"
  node "$src/verify-wasm.mjs"
  if [ "${ATTO_REQUIRE_EIGHT_GUESTS:-}" = 1 ]; then
    node "$src/denials.mjs" "$1" llvm java graal forge cranelift rs net
    node "$src/parity.mjs" "$1" all
  elif [ "${ATTO_REQUIRE_SEVEN_GUESTS:-}" = 1 ]; then
    node "$src/parity.mjs" "$1" seven
  elif [ "${ATTO_FORGE_ONLY:-}" = 1 ] && [ "${ATTO_NATIVE_PAIR:-}" != 1 ]; then
    node "$src/parity.mjs" "$1" wasm
  fi
  node "$src/theatre.mjs" "$d" model
  node "$src/ledger.mjs" "$d" "$1"
  node "$src/delivery.mjs" "$d"
  node "$src/wal.mjs" "$d" "$1" handoff wasm
else
  node "$src/wal.mjs" "$d" "$1" handoff
fi
