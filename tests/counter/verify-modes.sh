#!/bin/sh
set -eu
src=$(cd "$(dirname "$0")" && pwd)
deps=$(cd "$src/../../deps" && pwd)
d=$(mktemp -d)
trap 'rm -rf "$d"' EXIT
cd "$d"
cmp "$deps/atto-source.java/src/main/java/dev/oreslang/compiler/DurableCounterSourceV1.java" \
    "$deps/atto-source.graal/src/main/java/dev/oreslang/compiler/DurableCounterSourceV1.java"
sh "$src/build-jvm.sh" "$deps/atto-source.java" java
sh "$src/build-jvm.sh" "$deps/atto-source.graal" graal
cp="truffle.jar:$(cat truffle.cp)"
# Detect actual runtime implementations. The optimizing runtime can choose
# interpretation for a cold call target, so do not claim JIT compilation.
mode=$(java --enable-native-access=ALL-UNNAMED -cp "$cp" GraalTurn graal/Broker.atto graal/Counter.atto)
test "$mode" = truffle-jvm-optimizing
node "$src/verify-java.mjs" "$mode" java --sun-misc-unsafe-memory-access=allow --enable-native-access=ALL-UNNAMED -cp "$cp" GraalTurn graal/Broker.atto
native-image -O1 -jar direct.jar -o direct-worker
node "$src/verify-java.mjs" direct-native-image ./direct-worker
native-image -O1 -Dtruffle.UseFallbackRuntime=true -cp "$cp" GraalTurn -o truffle-worker
mode=$(./truffle-worker graal/Broker.atto graal/Counter.atto)
test "$mode" = truffle-native-image-interpreter-only
node "$src/verify-java.mjs" "$mode" ./truffle-worker graal/Broker.atto
sha256sum direct.jar truffle.jar direct-worker truffle-worker
