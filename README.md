# atto-actor-abi.c

Shared C17 descriptors and compatibility checks for Atto actor images, hot upgrades and durable turns.

[Atto specification](https://github.com/atto-lang/atto-spec) defines normative language semantics, including [actor extension negotiation v1](https://github.com/atto-lang/atto-spec/blob/main/language/actor-extension-negotiation-v1.md), [actor language-host ABI v1](https://github.com/atto-lang/atto-spec/blob/main/language/actor-language-host-abi-v1.md), and [polyglot actor guest contract v1](https://github.com/atto-lang/atto-spec/blob/main/architecture/polyglot-actor-guest-contract-v1.md).

## Related foreign-actor and hotload repositories

These repositories remain separate by layer and isolation boundary while sharing the extension model declared in `<atto/actor_abi.h>`:

| Repository | Layer / ABI surface | Extension bit(s) | Role |
| --- | --- | --- | --- |
| **atto-actor-abi.c** (this repo) | Stateless C17 `<atto/actor_abi.h>` | `ATTO_ACTOR_CORE_V1` .. `CAPABILITY_V1` | 56-byte image prefix, 152-byte loader manifest, extension negotiation, same-layout vs migrated upgrade checks, and fenced durable-turn proposal checks |
| [atto-polyglot-actors](https://github.com/atto-lang/atto-polyglot-actors) | In-process C11 host `<atto/actor.h>` + FFI bindings | `ATTO_ACTOR_POLYGLOT_V1` | Pull-based in-process foreign-actor runtime (`Offset32` copy-only heaps, turn isolation, wake tickets, `MIGRATE` rollback) for Python, Node.js, Ruby, Java, Rust, .NET, PHP, Erlang, and Go |
| [atto-proxy-workers](https://github.com/atto-lang/atto-proxy-workers) | Out-of-process framed IPC + SDKs | `ATTO_ACTOR_PROXY_V1` | Cross-process actor worker protocol (`stdio`, `unix-socket`, `tcp`, `shared-memory`), fenced listener delivery, and worker SDKs (C++, Go, Java, Scala, Erlang, Rust) for OS-isolated foreign runtimes |
| [atto-native-hotload.c](https://github.com/atto-lang/atto-native-hotload.c) | Native loader `<atto_image.h>` | `ATTO_ACTOR_HOTLOAD_V1`, `MIGRATION_V1` | Dynamic library loading, generation lifetimes, and suspended-frame lease tracking matching `atto_actor_image_v1` |

Pre-release. No backend certification or stable binary release yet.

## Build and test

Run `sh tests/run.sh` with C17 and C++17 compilers, or use CMake.

```sh
cmake -S . -B build -DCMAKE_BUILD_TYPE=Release
cmake --build build
ctest --test-dir build --output-on-failure
cmake --install build --prefix "$PWD/dist"
```

Link the static library and include `<atto/actor_abi.h>`. Only the tests require C++.
For optional differential tests, pass the absolute checkout roots of
atto-native-hotload.c and atto-polyglot-actors to tests/run.sh, in that order.
Run `z3 proofs/admission.smt2` expecting two unsat results. These check the
capability and byte-budget formulas only.

## Candidate synchronous profile

The native-endian 56-byte image is the seven-word prefix shared with native
hotload v1. A compiled image exports eight words, `atto_actor_image_export_v1`:
the prefix and the heap slot capacity. LLVM's loader reads all eight.
The separate 152-byte manifest binds it to type, target, physical layout,
capability bits, snapshot and reply schemas, and an artifact digest.
Never read an old image as the larger manifest. Use a trusted loader to
construct the latter after verifying actual bytes, dependencies, permissions
and provenance. Registry IDs must resolve identically on both sides.
The ten extension bits declare v1 requirements. They do not install services.
A minimal core image uses zero fields, schemas, layout and protocols.
Hotload requires 1–4096 fields, DATA and CONTROL. Task images are unsupported.

1. Call `atto_actor_validate_v1` with the extensions actually supported by the host.
2. Call `atto_actor_upgrade_v1` before freezing dispatch. Only OK admits the
   same-layout path. MIGRATION_REQUIRED blocks direct publication. The host
   must validate a separate migration, drain outstanding work, enforce leases
   and atomically publish or abort under the deployment contract.
3. For an already admitted durable image, call `atto_actor_check_proposal_v1`
   with a broker-owned expected fence. Revision zero is allowed. Bind generation
   to the exact image and request to the authenticated command. Decode and validate
   payloads and effects separately. Recheck the fence atomically with the snapshot,
   receipt, alarms and outbox commit before publishing success.

All pointers refer to complete, readable native objects, immutable for the call.
Views borrow host-validated storage and may be null only at zero length.
The checks retain no pointers, allocate nothing and never dereference payloads.
No raw struct is a network or storage encoding. No loader, dispatch, migration
executor, database or distributed lease service is provided here.

See [deployment](https://github.com/atto-lang/atto-spec/blob/main/architecture/actor-deployment-api-v1.md)
and [durable turns](https://github.com/atto-lang/atto-spec/blob/main/language/actor-persistence-v1.md).

## Negotiation and recovery tests

Use atto_actor_negotiate_v1 before manifest admission. Each requested bit has a
major and minimum minor version, indexed from bit zero. Core is required.
Required and optional sets must be disjoint. Unsupported optional features and
their unusable dependents drop out. Missing required features fail with an
empty output. Pass the selected mask as the host ceiling during validation.
Callers supply separate input and output objects.

The recovery job pins eight compiler revisions and two C hosts in [abi.yml](.github/workflows/abi.yml).
With those checkouts, run the following commands on Linux with Node 24.24,
C17, C++20, JDK 21 and Clang or x86-64 libLLVM 19.

```sh
d="$PWD/deps"
sh tests/run.sh "$d/atto-native-hotload.c" "$d/atto-polyglot-actors"
sh tests/counter/run.sh "$d/atto-source.js" "$d/atto-source.llvm" "$d/atto-source.java"
```

The first test compares native descriptors and exercises a live polyglot host
through failed migration, rollback, retry and queued mail. The second runs a
restricted compiled JS Counter guest in a single-actor SQLite WAL harness.
The host stages a constant field, commits the image digest, epoch and snapshot,
and checks durable proposals through a test-only C bridge. It kills processes
during migration and on both sides of turn commit, then retries every request.
The outbox records intent only. Java and LLVM compiler-generated codecs restore
the recovered snapshot.

The three-checkout test exercises a single-host ownership transfer through
JS → LLVM → JS → JVM → JS. Each process must present its pinned generation,
epoch and executable digest before accessing receipts or running a new turn.
The broker checks the actual LLVM and JVM output against the generated JS
reference. Both workers compose the generated count transition with a generated
two-field codec, carrying the limit unchanged. A previously admitted proposal
fails even before the revision advances. A native restart advances the epoch
while retaining the generation. The transfer back to JS is killed on both
sides of claim commit. Reusing the old JS artifact cannot revive its old owner.

| Image | Committed requests |
| --- | --- |
| JS before and after schema upgrade | 1–200 |
| Native LLVM including replay after death at 201 | 201–300 |
| Returning JS | 301 |
| JVM | 302–400 |
| Returning JS after checking all 400 receipts | 401 |

To exercise an additional trusted worker, set ATTO_NET_WORKER to the absolute
path of the `net-turn` binary built from the two .NET compiler outputs and
[NetTurn.cs](tests/counter/NetTurn.cs) by the recovery workflow. This adds a transfer to that worker at 402 and back to JS
at 403. The harness checks bytes and behavior. It cannot attest that a supplied
binary came from NativeAOT. Record compiler and artifact provenance separately.

This is a single-host SQLite test with a trusted broker and fixed images.
It does not certify distributed leases, delivery of outbox effects, arbitrary
actor migration or power-loss behavior.

## Scalar migration and lifecycle checks

The Counter upgrade passes decoded state through `atto_actor_migrate_scalars_v1`
before the new guest encodes its snapshot. A trusted loader must bind the field
table to the correct manifest. Stable nonzero field IDs, distinct within each
shape, determine where each value moves. Existing i64 or Boolean fields retain
their value. A new field needs a typed constant. A removal, type change,
unknown flag, invalid Boolean or protocol change fails before output is written.
Reordering requires an updated logical schema ID. The profile permits up to
256 fields and uses a fixed 512-byte index array. Input and output storage
must be disjoint. The host still owns quiescence, commit and rollback.

The lifecycle test explores a finite model of two request IDs, three epochs,
one delayed proposal and atomic durable storage. It checks stale admission,
receipt and outbox conservation and conflicting retries. Nine deliberately
broken variants must fail. This is a safety check under the stated assumptions.

## Optional Rust/Wasm round trip

Pass the Rust checkout as the fourth argument to run the additional stage.

```sh
sh tests/counter/run.sh "$d/atto-source.js" "$d/atto-source.llvm" "$d/atto-source.java" "$d/atto-source.rs"
```

Use Cargo with the `rs` revision from [compilers.json](tests/counter/compilers.json).
The compiler emits the single-count Wasm transition. The Node adapter checks
its descriptor and the two-field checkpoint and preserves the second field.
With the standard three-backend prefix, Wasm commits request 402 and the
returning JS owner replays 402 and commits 403. If the separate external
worker is enabled first, the Wasm round trip adds 404 and 405 instead.

### Ledger recovery test

The four-checkout run also exercises a single-host SQLite WAL ledger. Two
processes submit each batch in opposite orders. The JS broker atomically
commits debit and credit snapshots, a request-bound receipt and an outbox ID.
Compiled JS counters and the Rust-emitted Wasm transition update integer
totals. The Rust compiler builds Ledger.atto as a separate scalar Wasm
guest. It checks the two balances, rejects overdrafts and returns the two
new balances packed into 16-bit fields. This encoding is specific to the
40,000-unit fixture. The broker checks both results against independently
computed snapshots before writing either one. It owns command identity,
storage, atomic commit and the second counter field.

Every owner binds the transfer module digest alongside the counter image.
A child with a different valid module and an unchanged epoch must fail both
a receipt replay and a new command. The boundary suite exercises 120,513
inputs. The Z3 model in proofs/ledger.smt2 checks conservation and replay
under atomic publication and shows a counterexample for a torn debit.
It models integer arithmetic and the commit rule, without proving generated
code or distributed consensus.

The test kills processes during migration, between debit and credit, before
commit and after commit before reply. Replacement owners advance the epoch
even when the code digest stays the same. A fresh process replays all 120
receipts, checks all four accounts against their snapshots and verifies that
40,000 minor units remain. This covers local recovery only. Network delivery,
distributed consensus and external outbox consumption are outside this test.

### Keyed Ledger handoff between Java and .NET

The [keyed job](.github/workflows/keyed.yml) uses its own compiler pins.
Both runtimes load one [declared durable Ledger](tests/keyed/Ledger.atto)
and take turns owning one SQLite file. Java commits a string, counter and
Boolean flag. The .NET NativeAOT process must recognize the first receipt
and append a Unicode message. Java then checks the saved schema, exact
state bytes and second receipt before running a suspending third turn.
The accumulated log exposes another startup, a duplicate or reordering.
This is a sequential ownership test on a local database.

### Live native upgrades and crash recovery

Run [Live actor upgrades and ledger recovery](.github/workflows/live-actors.yml)
manually on Linux. Each job verifies its own compiler revisions and trees.
The tests use the actor hosts and fixtures in those compiler repositories.

The native job runs the LLVM trial suite under AddressSanitizer and
UndefinedBehaviorSanitizer with one and two scheduler threads. It then
loads LLVM images in a Cranelift program and Cranelift images in an LLVM
program. These trials cover retained state, migration failures, queued
mail and rollback in live actors.

The ledger job alternates an LLVM host and a .NET CLR host on one SQLite
file through 20 process kills. Each host must make progress. For each key,
the recovered count must include every acknowledged message and cannot
exceed the attempted count. The check covers sequential crash recovery
on a local filesystem. It makes no claim about power loss or simultaneous
writers.

### Outbox delivery over loopback

After the ledger test, a sender reads those same 120 receipts and sends
transfer events over HTTP to a separate process with its own SQLite file.
The consumer updates account deltas and records the complete event in one
transaction. A matching retry returns the original event. A conflicting
payload for the same ID returns HTTP 409. The sender records completion
only after receiving a matching response.

Forced exits cover a partial consumer update, a lost reply after commit,
and a sender crash before persisting the acknowledgement. The test checks
the consumer database at each boundary and rejects a mismatched reply.
The fixture assumes one trusted ledger with globally unique transfer IDs
within that ledger. It exercises at-least-once delivery and idempotent
local effects on one host. It does not implement Proxy routing or consensus.

### Eight-guest recovery and checkpoint interoperability

The full job exercises eight compiler repositories. Java runs generated
bytecode from a standalone JAR. Graal constructs a Truffle call target
from the guarded source on a separate class path, with no Java transition
class. The recovery test requires the interpreter-only Truffle runtime.

| Worker | Committed requests in the full job |
| --- | --- |
| JS, including the schema change | 1–200 |
| LLVM, including death after commit 201 | 201–300 |
| JS | 301 |
| Java | 302–399 |
| Graal, killed after commit and before reply | 400 |
| JS, after replaying receipts 1–400 | 401 |
| .NET NativeAOT, then JS | 402–403 |
| Rust-emitted Wasm, then JS | 404–405 |
| Forge, killed after commit and before reply | 406 |
| Cranelift, after replaying 406 | 407 |
| JS, after replaying 407 | 408 |

Graal replays 399, refuses a conflicting retry and commits 400. The
previous Java owner loses authority even to read a receipt. The broker
checks the epoch, generation, digest, second field, receipts and outbox.

To reproduce the full run, follow [the recovery job](.github/workflows/abi.yml)
to build the native workers. Use absolute paths for `ATTO_NET_COMPILER`,
`ATTO_NET_WORKER`, `FORGE_SCALAR` and `ATTO_CRANELIFT_COMPILER`. With
GraalVM JDK 25, Maven and the pinned checkouts, run

```sh
d="$PWD/deps"
export ATTO_REQUIRE_EIGHT_GUESTS=1 ATTO_GRAAL_ROOT="$d/atto-source.graal"
sh tests/counter/run.sh "$d/atto-source.js" "$d/atto-source.llvm" "$d/atto-source.java" "$d/atto-source.rs"
```

The `all` profile requires 65 independently encoded ATTOST01 cases per
worker (520 results) and 64 directed exchanges including self-reads.
Negative frames include invalid field tags and schema IDs with recomputed
checksums. Each producer's output must match the expected bytes before the
consumer runs. The JSON report includes modes, artifact hashes and the
broker source hash. Recovery and checkpoint exchange are separate checks.

Use `ATTO_REQUIRE_SEVEN_GUESTS=1` without the Graal root for the previous
seven-worker run. For JS, LLVM, Java and Forge only, use the three-checkout
command with `ATTO_FORGE_ONLY=1` and `FORGE_SCALAR`. This checks 260 frames,
16 directed exchanges and 403 commits. Partial profiles cannot qualify
missing workers.

Run `sh tests/counter/verify-modes.sh` separately with both compiler
checkouts under `deps`. It checks the optimizing Truffle JVM runtime and
builds direct and interpreter-only Truffle Native Images. Each must pass
three valid and 49 invalid frames. The runtime type alone cannot establish
that a call target was optimized. A native executable containing a Truffle
interpreter cannot certify sealed, fully AOT guest execution.

### Source contract and library layers

[Broker.atto](tests/counter/Broker.atto) is byte-identical to the pinned
[platform broker fixture](https://github.com/atto-lang/atto-platform-conformance/blob/d0aae7c2d9245264738730b578eb057f4f9a036c/fixtures/actors/persistence/durable_counter_broker_v1.atto).
The broker profile has one guarded increment. All eight compilers must reject
the ten common mutations and one additional undeclared field in [denials.mjs](tests/counter/denials.mjs),
including direct state access and writing through a read guard. A crash,
timeout, missing diagnostic or published guest fails the test.
The two-field checkpoint has its own schema. The harness reads literal
fixtures and never rewrites a handler to access private storage.

[Counter.atto](tests/counter/Counter.atto) additionally checks inline
initialized state, an explicit write effect and a synchronous guarded
`set` against [durable actors](https://github.com/atto-lang/atto-spec/blob/75b0328df56148b81bc1b3952dad79d97272622f/spec/22-persistent-actors-and-storage.md)
and [guarded state](https://github.com/atto-lang/atto-spec/blob/75b0328df56148b81bc1b3952dad79d97272622f/language/actor-attached-state-and-lifecycle-v1.md).
The [guarded workflow](.github/workflows/guarded.yml) pins a second set of
compiler revisions. It compiles this one literal actor separately on JS,
LLVM, Forge, Cranelift, Java, Graal, .NET and Rust/Wasm. Java runs direct
generated classes. Graal executes an independent Truffle call target.
Each worker must match 65 binary frames, and all 64 ordered checkpoint
handoffs must preserve both the increment and the untouched limit. The
[negative tests](tests/counter/denials.mjs) require 18 invalid inputs per
compiler to fail with a diagnostic and no emitted artifact.

[Checkpoint.atto](tests/counter/Checkpoint.atto) describes the broker's
two-field envelope. Seven compilers generate its codec. The Rust/Wasm
guest supplies the single-field descriptor and transition, and the host
adapter validates and preserves the second field. This gate exercises
the bounded transition and checkpoint interoperability only. The original
broker job separately tests crash recovery and fenced publication.

To run with the revisions and toolchains in the guarded workflow, place
the eight compiler checkouts under one directory and run
`sh tests/counter/guarded.sh /path/to/deps`. The workflow also verifies
the compiler commits and Git trees before building.

The [shared library rules](https://github.com/atto-lang/atto-common-source/blob/969ce2699bd4f6e24901e18c56b4b85bca3e6984/contracts/library-layers-v1.json)
define four profiles. Core is allocation-free. Alloc adds explicit allocator
access. Hosted std and actor separately depend on core and alloc. Deployment
and code image leases belong to actor, routing arithmetic to core, and the
broker owns storage and process control. CI checks actual imports, capabilities,
deployment vectors, lease interleavings, five faulty variants and the shared
Z3 obligations. Those models do not attest runtime unloading or execution
of the shared modules on every backend.

### Scope across atto-source.* repositories

| Repository suffix | Durable Counter coverage |
| --- | --- |
| js, llvm, java, graal, net, rs, forge, cranelift | Required by the full job |
| atto, c, hdl, realtime, rust, wasmtime | No qualified worker in this harness |
| compcert, gcc, haskell, lean, mlir, ocaml, qbe, zig | Scaffolds without a qualifying test |
| mini | Actors excluded by the target contract |

[compilers.json](tests/counter/compilers.json) records the inventory and
pins. Run `node --test tests/counter/coverage.test.mjs` to compare it with
the workflow. Set `ATTO_COUNTER_DEPS` to the directory containing all eight
Git checkouts to verify their revisions. The rs compiler emits Wasm here.
The rust compiler and wasmtime runtime require separate evidence.

### Delayed worker replies during a ledger handoff

The ledger fixture runs compiled Atto transfer policy in separate processes
over loopback TCP. It uses the [Proxy Workers draft v1 framing](https://github.com/atto-lang/atto-proxy-workers/blob/main/protocol/specification/v1.md)
and [envelope](https://github.com/atto-lang/atto-proxy-workers/blob/main/protocol/schemas/envelope-v1.json).
Each connection handles one request after a version handshake and checks
a per-worker token passed over parent IPC and the expected module digest.
The actor generation carries the activation epoch for this single actor.
Transport request IDs and durable transfer IDs are independent.

The broker releases its database lock while a worker computes. It checks
ownership before receipt lookup and verifies the starting ledger revision
before a new commit. Receipt count is a revision only because this fixture
retains every receipt and creates exactly one for each committed transfer.

The test holds an epoch-5 reply until epoch 6 commits the same request,
then rejects the old reply. It also rejects a delayed proposal for disjoint
accounts after another transfer advances the ledger, catches an incorrect
credit, and kills a worker before reply. An explicit retry succeeds once.
One SQLite database remains the authority. The fixture assumes trusted
local processes and does not exercise Theatre placement, replicated
storage, authenticated remote transport or cross-machine partitions.

### Theatre Raft recovery fixture

The independent theatre job overlays abi_handoff_test.go onto a temporary
copy of the pinned [Theatre Raft reference](https://github.com/atto-lang/atto-common-source/tree/1dcff03b4561db1627d150a2c2a66b7beb287357/verification/theatre-raft-reference).
It builds the Go race test binary and uses the existing five loopback voter
processes and authenticated relay. It runs file and SQLite storage separately.
Each run partitions the first leader with one follower, checks that their
proposal stays unapplied, and lets the majority commit a handoff from A to B
and back to A. After healing and restarting all five voters, the test exports
each recovered applied history. The Node harness replays each history using
the compiled Ledger.atto module and checks ownership, revision, idempotent
replies, effect IDs and balance conservation. Guest execution is offline
replay. The existing SQLite broker still owns live publication.

The local four-checkout run executes the deterministic replay model only.
To run the voter fixture separately with Go 1.23 or newer, a C compiler,
SQLite headers, Node 24 and the compiled ledger module, use:

```sh
sh tests/counter/theatre.sh /absolute/path/to/atto-common-source /absolute/path/to/ledger.wasm
```

The handoff SMT checks cover quorum intersection for one fixed term and
position, and old activation rejection assuming strictly increasing epochs.
They include counterexamples for a two-vote threshold and missing epoch
validation. They do not prove Raft, liveness or remote deployment.
