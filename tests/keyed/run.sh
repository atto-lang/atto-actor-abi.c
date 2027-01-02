#!/bin/sh
# Build two real hosts for one guest in a scratch directory.
set -eu
src=$(cd "$(dirname "$0")" && pwd)
jroot=${1:?absolute path to atto-source.java}
nroot=${2:?absolute path to atto-source.net}
d=$(mktemp -d)
trap 'rm -rf "$d"' EXIT
mkdir "$d/guest" "$d/host"
cp "$src/Ledger.atto" "$d/guest/ledger.atto"
export ATTO_LEDGER_SOURCE="$d/guest/ledger.atto"
# The common source must differ from both upstream ledgers only by the
# explicit durable declaration and comments.
for original in "$jroot/src/test/resources/durable-general-actors/ledger.atto" \
                "$nroot/verification/fixtures/durable-general-actors-v1/ledger.atto"; do
  sed '/^\/\//d;s/^define actor Ledger as$/define durable actor Ledger as/' "$original" > "$d/expected"
  sed '/^\/\//d' "$ATTO_LEDGER_SOURCE" > "$d/actual"
  cmp "$d/expected" "$d/actual"
done
sha256sum "$ATTO_LEDGER_SOURCE"
cp "$src/NetLedger.cs" "$src/NetLedger.csproj" "$d/host/"
dotnet build "$nroot/compiler/Ores.Net.Compiler" -c Release -o "$d/compiler" --nologo -v q
dotnet "$d/compiler/oresnet.dll" emit-owned-nominal-modules-csharp "$ATTO_LEDGER_SOURCE" \
  --root "$d/guest" --out "$d/host/Ledger.g.cs"
dotnet publish "$d/host/NetLedger.csproj" -c Release -r linux-x64 -p:AttoNetRoot="$nroot" \
  -o "$d/native" --nologo -v q
export ATTO_NET_LEDGER="$d/native/NetLedger"
bash "$nroot/verification/assert-linux-native-release.sh" "$ATTO_NET_LEDGER"
cd "$jroot"
mvn -B -ntp test-compile dependency:build-classpath -Dmdep.includeScope=test -Dmdep.outputFile="$d/java.cp"
mvn -B -ntp -q dependency:get -Dartifact=org.junit.platform:junit-platform-console-standalone:1.11.4
junit="$HOME/.m2/repository/org/junit/platform/junit-platform-console-standalone/1.11.4/junit-platform-console-standalone-1.11.4.jar"
cp="$junit:target/classes:target/test-classes:$(cat "$d/java.cp")"
javac -proc:none -cp "$cp" -d "$d/classes" "$src/KeyedHandoffTest.java"
java --enable-native-access=ALL-UNNAMED -cp "$d/classes:$cp" org.junit.platform.console.ConsoleLauncher execute \
  --select-class dev.oreslang.runtime.KeyedHandoffTest \
  --select-class dev.oreslang.runtime.AttoDurableGeneralActorsGuestTest --fail-if-no-tests
cmp "$ATTO_LEDGER_SOURCE" "$src/Ledger.atto"
