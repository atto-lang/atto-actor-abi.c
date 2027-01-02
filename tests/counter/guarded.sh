#!/bin/sh
# Compile one literal guarded actor with every required compiler. The schema
# is a separate broker envelope. The Wasm adapter owns its second field.
set -eu
src=$(cd "$(dirname "$0")" && pwd)
deps=$(cd "${1:?directory containing the eight compiler checkouts}" && pwd)
tmp=$(mktemp -d)
trap 'rm -rf "$tmp"' EXIT
cd "$tmp"
actor="$src/Counter.atto"
schema="$src/Checkpoint.atto"
sha256sum "$actor" "$schema"
cc=${CC:-cc}
cxx=${CXX:-c++}
"$cc" -std=c17 -O2 -Wall -Wextra -Werror -c "$src/native-turn.c" -o driver.o

cpp="$deps/atto-source.llvm/src/main/cpp"
"$cxx" -std=c++20 -I"$cpp" -I"$cpp/oreslang/backend" "$src/emit.cpp" -o emit
./emit "$actor" "$schema"
clang -c codec.ll transition.ll
"$cc" driver.o codec.o transition.o -o native-turn

cmake -S "$deps/atto-source.forge" -B forge -DCMAKE_BUILD_TYPE=Release
cmake --build forge --target forge_scalar --parallel 2
export FORGE_SCALAR="$tmp/forge/forge_scalar"
"$FORGE_SCALAR" --durable-counter-actor-v1 "$actor" -o forge-turn.cpp
"$FORGE_SCALAR" --durable-scalar-codec-v1 "$schema" -o forge-codec.cpp
"$cxx" -std=c++20 -O2 driver.o forge-turn.cpp forge-codec.cpp -o forge-turn

export CARGO_PROFILE_DEV_DEBUG=0
cargo +1.97.0 build --locked --manifest-path "$deps/atto-source.cranelift/Cargo.toml" --target-dir cl --bin orescranelift
export ATTO_CRANELIFT_COMPILER="$tmp/cl/debug/orescranelift"
"$ATTO_CRANELIFT_COMPILER" emit-durable-counter-object "$actor" > cl-turn.o
"$ATTO_CRANELIFT_COMPILER" emit-durable-scalar-object "$schema" > cl-codec.o
"$cc" driver.o cl-turn.o cl-codec.o -o cl-turn

cargo build --offline --locked --manifest-path "$deps/atto-source.rs/Cargo.toml" --target-dir rust --bin attoc
rust/debug/attoc --durable-counter-actor-v1 "$actor" -o counter.wasm
cp "$src/wasm-turn.mjs" .
node "$src/verify-wasm.mjs"

for backend in java graal; do
  sh "$src/build-jvm.sh" "$deps/atto-source.$backend" "$backend" guarded
done
cmp graal/Counter.atto "$actor"
cmp AttoDurableScalarV1.java graal/AttoDurableScalarV1.java
node "$src/verify-java.mjs"

net="$deps/atto-source.net"
dotnet publish "$net/compiler/Ores.Net.Compiler/Ores.Net.Compiler.csproj" -c Release -r linux-x64 -o compiler-net -warnaserror
export ATTO_NET_COMPILER="$tmp/compiler-net/oresnet"
bash "$net/verification/assert-linux-native-release.sh" "$ATTO_NET_COMPILER"
mkdir net-src
cp "$src/NetTurn.cs" "$src/NetTurn.csproj" net-src/
"$ATTO_NET_COMPILER" emit-durable-counter-v1 "$actor" --out "$tmp/net-src/Transition.g.cs"
"$ATTO_NET_COMPILER" emit-durable-scalar-codec-v1 "$schema" --out "$tmp/net-src/Codec.g.cs"
dotnet publish net-src/NetTurn.csproj -c Release -r linux-x64 -o net-guest -warnaserror
bash "$net/verification/assert-linux-native-release.sh" "$tmp/net-guest/net-turn"
cp net-guest/net-turn .

js="$deps/atto-source.js"
node "$src/denials.mjs" "$js" --guarded llvm java graal forge cranelift rs net
node "$src/parity.mjs" "$js" all guarded
