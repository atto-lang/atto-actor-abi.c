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

/* Native LLVM / atto-native-hotload.c prefix. Never append fields here. */
#define ATTO_ACTOR_IMAGE_MAGIC_V1 UINT64_C(0x3154434F4F545441)
typedef struct {
    uint64_t magic, abi_version, field_count, state_schema_id;
    uint64_t protocol_id, flags, supervisor_protocol_id;
} atto_actor_image_v1;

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
