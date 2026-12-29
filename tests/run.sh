#!/bin/sh
set -eu
cd "$(dirname "$0")/.."
d=$(mktemp -d)
trap 'rm -rf "$d"' EXIT
cc=${CC:-cc}
cxx=${CXX:-c++}
flags="-Iinclude -Wall -Wextra -Werror -pedantic ${CFLAGS:-}"
$cc -std=c17 $flags -ffreestanding -c src/actor_abi.c -o "$d/lib.o"
$cc -std=c17 $flags tests/check.c "$d/lib.o" -o "$d/check"
"$d/check"
$cc -std=c17 $flags tests/migration.c "$d/lib.o" -o "$d/migration"
"$d/migration"
$cc -std=c17 $flags tests/lifecycle.c -o "$d/lifecycle"
"$d/lifecycle"
$cxx -std=c++17 $flags tests/link.cpp "$d/lib.o" -o "$d/link"
"$d/link"
if [ "$#" -eq 2 ]; then
    $cc -std=c17 $flags -I"$1/include" -I"$2/src/include" tests/interop.c \
        "$1/src/core/atto_image.c" "$d/lib.o" -o "$d/interop"
    "$d/interop"
    echo "PASS host headers and 32 native upgrade comparisons"
    $cc -std=c17 $flags -I"$2/src/include" tests/host.c "$2/src/actor.c" "$d/lib.o" -pthread -o "$d/host"
    "$d/host"
elif [ "$#" -ne 0 ]; then
    exit 2
fi
