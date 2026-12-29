#!/bin/sh
set -eu
cd "$(dirname "$0")/../.."
d=$(mktemp -d)
trap 'rm -rf "$d"' EXIT
${CC:-cc} -std=c17 -O2 -Wall -Wextra -Werror -pedantic -Iinclude tests/counter/gate.c src/actor_abi.c -o "$d/gate"
node tests/counter/wal.mjs "$d" "${1:?absolute path to atto-source.js}"
if [ "$#" = 1 ]; then exit 0; fi
[ "$#" = 3 ] || exit 2
src=$PWD/tests/counter
cd "$d"
${CXX:-c++} -std=c++20 -I"$2/src/main/cpp/oreslang/backend" "$src/emit.cpp" -o emit
./emit
if command -v clang >/dev/null; then
  clang -c codec.ll transition.ll
else
  python3 "$src/llvm-object.py"
fi
${CC:-cc} -std=c17 "$src/restore.c" codec.o transition.o -o restore
./restore <snapshot
java -m jdk.compiler/com.sun.tools.javac.Main -d . "$3/src/main/java/dev/oreslang/compiler/DurableScalarSourceV1.java" "$src/Emit.java"
java -cp . Emit
java -m jdk.compiler/com.sun.tools.javac.Main -d . AttoDurableScalarV1.java "$src/Restore.java"
java -cp . Restore <snapshot
${CC:-cc} -std=c17 -Wall -Wextra -Werror "$src/native-turn.c" codec.o transition.o -o native-turn
node "$src/wal.mjs" "$d" "$1" handoff
