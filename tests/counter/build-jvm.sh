#!/bin/sh
# Build each compiler on its own class path in the temporary worker directory.
set -eu
src=$(cd "$(dirname "$0")" && pwd)
root=${1:?compiler checkout}
kind=${2:?java or graal}
case "$kind" in java|graal) ;; *) exit 2 ;; esac
shift 2
case "$*" in ''|guarded) ;; *) exit 2 ;; esac
mkdir -p "compiler-$kind/source"
ln -s "$root/src/main/java/dev" "compiler-$kind/source/dev"
javac_main(){
  java -m jdk.compiler/com.sun.tools.javac.Main -proc:none "$@"
}
javac_main -sourcepath "compiler-$kind/source" -d "compiler-$kind" "$src/Emit.java"
if [ "$kind" = java ]; then
  java -cp compiler-java Emit "$src" "$@"
  javac_main -d . AttoDurableScalarV1.java AttoDurableCounterV1.java \
    "$src/Restore.java" "$src/JavaTurn.java" "$src/CounterFrame.java"
  # A JRE with the compiler module may not ship the jar launcher.
  java -m jdk.jartool/sun.tools.jar.Main --create --file direct.jar --main-class JavaTurn \
    JavaTurn.class CounterFrame.class AttoDurableScalarV1.class AttoDurableCounterV1.class
else
  mkdir -p graal
  (cd graal && java -cp ../compiler-graal Emit "$src" "$@" codec-only)
  if [ -z "${ATTO_TRUFFLE_CP:-}" ]; then
    mvn -q -B -ntp -f "$root/pom.xml" dependency:build-classpath -Dmdep.includeScope=runtime \
      -Dmdep.outputFile="$PWD/truffle.cp"
    ATTO_TRUFFLE_CP=$(cat truffle.cp)
  fi
  test -n "$ATTO_TRUFFLE_CP"
  javac_main -cp "$ATTO_TRUFFLE_CP" -sourcepath compiler-graal/source -d graal \
    graal/AttoDurableScalarV1.java "$src/CounterFrame.java" "$src/GraalTurn.java"
  test ! -e graal/AttoDurableCounterV1.class
  cp "$src/Broker.atto" "$src/Counter.atto" graal/
  java -m jdk.jartool/sun.tools.jar.Main --create --file truffle.jar --main-class GraalTurn \
    -C graal dev -C graal CounterFrame.class -C graal GraalTurn.class -C graal AttoDurableScalarV1.class
  printf '%s' "$ATTO_TRUFFLE_CP" > truffle.cp
  java --enable-native-access=ALL-UNNAMED -Dtruffle.UseFallbackRuntime=true \
    -cp "truffle.jar:$ATTO_TRUFFLE_CP" GraalTurn graal/Broker.atto graal/Counter.atto > truffle.mode
  grep -Fx truffle-jvm-interpreter-only truffle.mode
fi
