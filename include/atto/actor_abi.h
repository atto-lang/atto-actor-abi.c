#ifndef ATTO_ACTOR_ABI_H
#define ATTO_ACTOR_ABI_H
#include <stdint.h>
#ifdef __cplusplus
extern "C" {
#endif

#define ATTO_ACTOR_CORE_V1 1u
#define ATTO_ACTOR_MESSAGE_V1 2u
#define ATTO_ACTOR_STATE_V1 4u
#define ATTO_ACTOR_POLYGLOT_V1 8u
#define ATTO_ACTOR_HOTLOAD_V1 16u
#define ATTO_ACTOR_MIGRATION_V1 32u
#define ATTO_ACTOR_DURABLE_V1 64u
#define ATTO_ACTOR_PROXY_V1 128u
#define ATTO_ACTOR_SUPERVISION_V1 256u
#define ATTO_ACTOR_CAPABILITY_V1 512u
#define ATTO_ACTOR_KNOWN_V1 1023u

typedef int32_t atto_abi_status;
#define ATTO_ABI_OK 0
#define ATTO_ABI_INVALID (-1)
#define ATTO_ABI_UNSUPPORTED (-2)
#define ATTO_ABI_INCOMPATIBLE (-3)
#define ATTO_ABI_ESCALATION (-4)
#define ATTO_ABI_MIGRATION_REQUIRED (-5)
#define ATTO_ABI_STALE (-6)
#define ATTO_ABI_LIMIT (-7)

/* First seven words of a native image descriptor, as in atto-native-hotload.c.
 * Embedded in the manifest below, so never append fields here. */
#define ATTO_ACTOR_IMAGE_MAGIC_V1 UINT64_C(0x3154434F4F545441)
typedef struct {
    uint64_t magic, abi_version, field_count, state_schema_id;
    uint64_t protocol_id, flags, supervisor_protocol_id;
} atto_actor_image_v1;

/* What a compiler exports as atto_actor_<Type>_abi_v1, word for word LLVM's
 * AttoActorCodeAbiV1. LLVM's loader reads all eight words and version 1 does not
 * say how many there are, so never export a bare prefix under that symbol.
 * slot_capacity: heap slots, field_count..4096. Manifests carry only the prefix;
 * a host that keeps the live heap must also compare slot_capacity. */
typedef struct {
    atto_actor_image_v1 prefix;
    uint64_t slot_capacity;
} atto_actor_image_export_v1;

/* Trusted loader metadata. IDs are nonzero, registry-scoped references. */
typedef struct {
    uint32_t version, size, extensions, reserved;
    uint64_t actor_type, target, layout, capabilities, snapshot_schema, reply_schema;
    uint8_t artifact_sha256[32];
    atto_actor_image_v1 image;
} atto_actor_manifest_v1;

atto_abi_status atto_actor_validate_v1(const atto_actor_manifest_v1 *manifest,
                                      uint32_t host_extensions);
atto_abi_status atto_actor_upgrade_v1(const atto_actor_manifest_v1 *active,
                                     const atto_actor_manifest_v1 *next,
                                     uint32_t host_extensions);

/* Registry-bound scalar fields. Values are i64 bit patterns or 0/1.
 * Bind in manifest order. An existing ID always carries its old value. */
#define ATTO_FIELD_I64_V1 1u
#define ATTO_FIELD_BOOL_V1 2u
#define ATTO_FIELD_CONSTANT_V1 1u
#define ATTO_SCALAR_LIMIT_V1 256u
typedef struct {
    uint64_t id;
    uint32_t kind, flags;
    uint64_t initial;
} atto_actor_field_v1;

typedef struct {
    uint64_t schema;
    uint32_t count;
    const atto_actor_field_v1 *fields;
} atto_actor_shape_v1;

/* Trusted decoded objects. The caller provides count readable fields in
 * each shape and disjoint unpublished output storage. Failure writes nothing.
 * Does not grant publication authority or update generation leases. */
atto_abi_status atto_actor_migrate_scalars_v1(
    const atto_actor_manifest_v1 *active, const atto_actor_manifest_v1 *next,
    uint32_t host_extensions, const atto_actor_shape_v1 *from,
    const atto_actor_shape_v1 *to, const uint64_t *values, uint32_t length,
    uint64_t *output, uint32_t capacity);

/* The broker supplies the authoritative expected fence from its transaction.
 * request identifies one command, including tenant-scoped payload binding. */
typedef struct {
    uint64_t tenant, namespace_id, actor, epoch, revision, generation, request;
} atto_actor_fence_v1;

typedef struct {
    const uint8_t *data;
    uint32_t length;
} atto_actor_view_v1;

typedef struct {
    atto_actor_fence_v1 fence;
    uint64_t snapshot_schema, reply_schema;
    atto_actor_view_v1 snapshot, reply, effects;
} atto_actor_proposal_v1;

atto_abi_status atto_actor_check_proposal_v1(const atto_actor_manifest_v1 *active,
    const atto_actor_fence_v1 *expected, const atto_actor_proposal_v1 *proposal,
    uint32_t total_limit);

/* Version selection is separate from the frozen image and manifest layouts.
 * Array index = extension bit position. Zero major denotes unavailable. */
#define ATTO_ACTOR_EXTENSION_COUNT_V1 10u
typedef struct { uint16_t major, minor; } atto_actor_version_v1;
typedef struct {
    uint32_t required, optional;
    atto_actor_version_v1 version[ATTO_ACTOR_EXTENSION_COUNT_V1];
} atto_actor_requirements_v1;

atto_abi_status atto_actor_negotiate_v1(const atto_actor_requirements_v1 *request,
    const atto_actor_version_v1 host[ATTO_ACTOR_EXTENSION_COUNT_V1], uint32_t *selected);

#ifdef __cplusplus
}
#endif
#endif
