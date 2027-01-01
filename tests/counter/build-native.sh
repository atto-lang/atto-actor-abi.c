#!/bin/sh
# Run inside the isolated test directory with absolute compiler paths.
set -eu
src=$(cd "$(dirname "$0")" && pwd)
node "$src/adapter.mjs"
cc=${CC:-cc}
cxx=${CXX:-c++}
"$cc" -std=c17 -O2 -Wall -Wextra -Werror -c "$src/native-turn.c" -o driver.o
"$1" --durable-counter-actor-v1 "$PWD/scalar-counter.atto" -o forge-turn.cpp
"$1" --durable-scalar-codec-v1 "$PWD/scalar-checkpoint.atto" -o forge-codec.cpp
"$cxx" -std=c++20 -O2 driver.o forge-turn.cpp forge-codec.cpp -o forge-turn
if [ "$#" = 1 ]; then exit 0; fi
"$2" emit-durable-counter-object "$PWD/scalar-counter.atto" > cl-turn.o
"$2" emit-durable-scalar-object "$PWD/scalar-checkpoint.atto" > cl-codec.o
"$cc" driver.o cl-turn.o cl-codec.o -o cl-turn
