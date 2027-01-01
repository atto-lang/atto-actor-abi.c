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

The recovery job pins six public source revisions in .github/workflows/abi.yml.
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
path of the verified native binary produced by the .NET Counter test using
ATTO_NET_WORKER_OUT. This adds a transfer to that worker at 402 and back to JS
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

Use Cargo with the pinned public compiler revision from
[atto-source.rs#566](https://github.com/atto-lang/atto-source.rs/pull/566).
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

### Seven-guest recovery and checkpoint interoperability

The recovery job pins JS, LLVM, JVM, .NET NativeAOT, Rust/Wasm, Forge and
Cranelift. Set `ATTO_REQUIRE_SEVEN_GUESTS=1` for the four-checkout command,
with absolute paths to `ATTO_NET_WORKER`, `FORGE_SCALAR` and
`ATTO_CRANELIFT_COMPILER`. For the three-checkout command, use
`ATTO_NATIVE_PAIR=1` and the two native compiler paths to add just Forge
and Cranelift to JS, LLVM and JVM. For a four-compiler run with Forge as
the only additional native guest, set `ATTO_FORGE_ONLY=1` and
`FORGE_SCALAR` with three checkouts. That profile checks 16 ordered pairs,
kills the Forge owner after commit 402 and returns to JS for replay and
commit 403. Requiring seven guests always enables the Cranelift worker.
The original shorter profiles remain
available. The workflow pins are in .github/workflows/abi.yml.

Each additional native compiler emits a transition and codec from the
adapted Counter and Checkpoint inputs. The same C driver links against each compiler's
output. The parity test compares all workers to independently encoded
ATTOST01 frames, including invalid field tags and schema IDs with valid
checksums. It checks 65 cases per worker and every ordered producer/consumer
pair, including self-reads. The seven-guest profile requires 49 pairs.

The full recovery test first checks the five-guest prefix through request
405. Forge commits 406 and is killed before replying. Cranelift replays 406
and commits 407. JS replays 407 and commits 408. Checks cover stale
activations, the second field, all receipts and all outbox entries.
This is a test of the restricted Counter profile. Hosts still supply the
storage and transaction logic.

### Source contract and library layers

The guarded Counter uses runtime-managed durability, inline mutable state,
an explicit write effect and one synchronous critical-write callback.
The two-field checkpoint adds an initialized limit. The target syntax follows
[actor persistence](https://github.com/atto-lang/atto-spec/blob/a37ca67490aa21c9ea5ccad0811dcfed49fb30c8/language/actor-persistence-v1.md)
and [guarded actor state](https://github.com/atto-lang/atto-spec/blob/a37ca67490aa21c9ea5ccad0811dcfed49fb30c8/language/actor-attached-state-and-lifecycle-v1.md).
The [platform registry](https://github.com/atto-lang/atto-platform-conformance/blob/6b01dac72960acd2431a21ccf738a595c20fff77/contracts/actor-attached-state-v1.json)
also requires direct field access, mutation under a read guard, escaping
state and suspension inside a guard to fail compilation.

The pinned scalar emitters still expect older input. Only the two exact
fixtures pass [the test adapter](tests/counter/adapter.mjs). It supplies
private scalar inputs to JS, LLVM, Java, Forge, Cranelift and Rust/Wasm.
The .NET worker is supplied separately. The broker serializes the turn.
Frame tests exercise checkpoint interchange and arithmetic. Direct
guarded-source acceptance, negative compiler diagnostics, actor scheduling
and full guest AOT remain unverified. The Node and JVM harnesses cannot
certify the platform's JIT-disabled deployment requirement.

CI runs the pinned [shared library audit](https://github.com/atto-lang/atto-common-source/blob/62e56dff9f4d93e5fc30b145763f19939f8624b7/docs/FREESTANDING_LIBRARY_LAYERS.md)
and checks the pure ledger policy against core restrictions. Actor declarations
belong to the actor platform and are excluded from all three library layers. Core permits no
allocator or OS dependency. Alloc requires an explicit allocator and
cannot depend on std. Hosted storage, process control and transport stay
in the harness and require target capabilities in a std implementation.
The C object check rejects undefined symbols on the CI host. These checks
provide structural evidence only. They do not establish adoption of shared
modules by a compiler or freestanding guest linkage.

### Scope across atto-source.* repositories

| Repository suffix | Durable Counter test coverage |
| --- | --- |
| js, llvm, java, net, rs, forge, cranelift | Required in the full job. An unexecuted job is pending. |
| atto, c, hdl, realtime, rust, wasmtime | No qualified adapter in this harness. |
| compcert, gcc, haskell, lean, mlir, ocaml, qbe, zig | Scaffold repositories. Unsupported compilation is not a passing actor test. |
| mini | Actors excluded by the Mini target contract. |

[compilers.json](tests/counter/compilers.json) records the inventory and
required revisions. Run `node --test tests/counter/coverage.test.mjs` to
check it against the workflow. Set `ATTO_COUNTER_DEPS` to the directory
containing the seven Git checkouts to check their HEADs as well.

The frame test emits JSON after validating every result, including the
intermediate checkpoint for each directed pair. The `all` profile requires
455 frame results and 49 pairs. With four source paths and
`ATTO_FORGE_ONLY=1`, the `wasm` profile exercises JS, LLVM, Java, Forge
and rs (325 results and 25 pairs). This narrower run leaves .NET and
Cranelift pending. Frame coverage and WAL recovery are separate checks.

The rs compiler emits Wasm here. The independent rust compiler and wasmtime
runtime require separate evidence. The former atto-source.wasm repository
now resolves to atto-runtime.wasm.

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
