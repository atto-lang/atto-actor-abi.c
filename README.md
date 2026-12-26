# atto-actor-abi.c

Shared C17 descriptors and compatibility checks for Atto actor images, hot upgrades and durable turns.

[Atto specification](https://github.com/atto-lang/atto-spec) defines language semantics.
[Native hotload](https://github.com/atto-lang/atto-native-hotload.c) owns loading and generation lifetimes.
[Polyglot actors](https://github.com/atto-lang/atto-polyglot-actors) owns the foreign actor host.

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

The native-endian 56-byte image mirrors LLVM and native hotload v1.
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
