#include <atto/actor_abi.h>
#include <stddef.h>

_Static_assert(sizeof(atto_actor_image_v1) == 56, "image prefix size");
_Static_assert(sizeof(atto_actor_image_export_v1) == 64, "exported image size");
_Static_assert(offsetof(atto_actor_image_export_v1, slot_capacity) == 56, "slot capacity");
_Static_assert(offsetof(atto_actor_image_v1, supervisor_protocol_id) == 48, "CONTROL");
_Static_assert(offsetof(atto_actor_manifest_v1, image) == 96, "manifest prefix");
_Static_assert(sizeof(atto_actor_manifest_v1) == 152, "manifest size");

atto_abi_status atto_actor_validate_v1(const atto_actor_manifest_v1 *m, uint32_t host)
{
    if (!m || m->version != 1 || m->size != sizeof *m || m->reserved)
        return ATTO_ABI_INVALID;
    const uint32_t e = m->extensions;
    if ((e & ~ATTO_ACTOR_KNOWN_V1) || (e & ~host))
        return ATTO_ABI_UNSUPPORTED;
    if (!(e & ATTO_ACTOR_CORE_V1) || !m->actor_type || !m->target ||
        (m->capabilities && !(e & ATTO_ACTOR_CAPABILITY_V1)))
        return ATTO_ABI_INVALID;
    uint8_t any = 0;
    for (unsigned i = 0; i < 32; ++i) any |= m->artifact_sha256[i];
    if (!any) return ATTO_ABI_INVALID;

    const atto_actor_image_v1 *d = &m->image;
    if (d->magic != ATTO_ACTOR_IMAGE_MAGIC_V1 || d->abi_version != 1 ||
        d->field_count > 4096 ||
        !!d->protocol_id != !!(e & ATTO_ACTOR_MESSAGE_V1) ||
        !!d->supervisor_protocol_id != !!(e & ATTO_ACTOR_SUPERVISION_V1) ||
        !!d->field_count != !!(e & ATTO_ACTOR_STATE_V1) ||
        !!d->state_schema_id != !!d->field_count || !!m->layout != !!d->field_count)
        return ATTO_ABI_INVALID;
    if (d->flags) return ATTO_ABI_UNSUPPORTED; /* synchronous profile only */
    if ((e & ATTO_ACTOR_HOTLOAD_V1) &&
        (!d->field_count || !d->protocol_id || !d->supervisor_protocol_id))
        return ATTO_ABI_INVALID;
    if ((e & ATTO_ACTOR_MIGRATION_V1) && !(e & ATTO_ACTOR_HOTLOAD_V1))
        return ATTO_ABI_INVALID;
    if ((e & ATTO_ACTOR_PROXY_V1) && !d->protocol_id) return ATTO_ABI_INVALID;
    if (e & ATTO_ACTOR_DURABLE_V1) {
        if (!m->snapshot_schema || !m->reply_schema || !d->field_count || !d->protocol_id)
            return ATTO_ABI_INVALID;
    } else if (m->snapshot_schema || m->reply_schema) return ATTO_ABI_INVALID;
    return ATTO_ABI_OK;
}

atto_abi_status atto_actor_upgrade_v1(const atto_actor_manifest_v1 *a,
                                     const atto_actor_manifest_v1 *b, uint32_t host)
{
    atto_abi_status s = atto_actor_validate_v1(a, host);
    if (s) return s;
    s = atto_actor_validate_v1(b, host);
    if (s) return s;
    if (!(a->extensions & ATTO_ACTOR_HOTLOAD_V1)) return ATTO_ABI_UNSUPPORTED;
    if (b->capabilities & ~a->capabilities) return ATTO_ABI_ESCALATION;
    if (a->extensions != b->extensions || a->actor_type != b->actor_type ||
        a->target != b->target || a->image.protocol_id != b->image.protocol_id ||
        a->image.supervisor_protocol_id != b->image.supervisor_protocol_id ||
        a->reply_schema != b->reply_schema) return ATTO_ABI_INCOMPATIBLE;
    if (a->layout != b->layout || a->image.field_count != b->image.field_count ||
        a->image.state_schema_id != b->image.state_schema_id ||
        a->snapshot_schema != b->snapshot_schema)
        return (a->extensions & ATTO_ACTOR_MIGRATION_V1) ?
            ATTO_ABI_MIGRATION_REQUIRED : ATTO_ABI_INCOMPATIBLE;
    return ATTO_ABI_OK;
}

atto_abi_status atto_actor_check_proposal_v1(const atto_actor_manifest_v1 *m,
    const atto_actor_fence_v1 *f, const atto_actor_proposal_v1 *p, uint32_t budget)
{
    atto_abi_status s = atto_actor_validate_v1(m, ATTO_ACTOR_KNOWN_V1);
    if (s) return s;
    if (!(m->extensions & ATTO_ACTOR_DURABLE_V1)) return ATTO_ABI_UNSUPPORTED;
    if (!p || !f || !f->tenant || !f->namespace_id || !f->actor || !f->epoch ||
        !f->generation || !f->request) return ATTO_ABI_INVALID;
    const atto_actor_fence_v1 *g = &p->fence;
    if (f->tenant != g->tenant || f->namespace_id != g->namespace_id ||
        f->actor != g->actor || f->epoch != g->epoch || f->revision != g->revision ||
        f->generation != g->generation || f->request != g->request)
        return ATTO_ABI_STALE;
    if (f->revision == UINT64_MAX) return ATTO_ABI_LIMIT;
    if (p->snapshot_schema != m->snapshot_schema || p->reply_schema != m->reply_schema)
        return ATTO_ABI_INCOMPATIBLE;
    const atto_actor_view_v1 parts[] = {p->snapshot, p->reply, p->effects};
    for (unsigned i = 0; i < 3; ++i) {
        if (parts[i].length && !parts[i].data) return ATTO_ABI_INVALID;
        if (parts[i].length > budget) return ATTO_ABI_LIMIT;
        budget -= parts[i].length;
    }
    return ATTO_ABI_OK;
}

atto_abi_status atto_actor_negotiate_v1(const atto_actor_requirements_v1 *r,
    const atto_actor_version_v1 host[ATTO_ACTOR_EXTENSION_COUNT_V1], uint32_t *selected)
{
    if (!selected) return ATTO_ABI_INVALID;
    *selected = 0;
    if (!r || !host || !(r->required & ATTO_ACTOR_CORE_V1) ||
        (r->required & r->optional)) return ATTO_ABI_INVALID;
    if (r->required & ~ATTO_ACTOR_KNOWN_V1) return ATTO_ABI_UNSUPPORTED;
    uint32_t mask = 0;
    for (unsigned i=0; i<ATTO_ACTOR_EXTENSION_COUNT_V1; ++i) {
        const uint32_t bit = 1u << i;
        if (!((r->required | r->optional) & bit)) continue;
        const atto_actor_version_v1 want = r->version[i];
        if (!want.major) return ATTO_ABI_INVALID;
        if (want.major == host[i].major && want.minor <= host[i].minor) mask |= bit;
    }
    if (!(mask & ATTO_ACTOR_MESSAGE_V1))
        mask &= ~(ATTO_ACTOR_PROXY_V1 | ATTO_ACTOR_DURABLE_V1 | ATTO_ACTOR_HOTLOAD_V1);
    if (!(mask & ATTO_ACTOR_STATE_V1))
        mask &= ~(ATTO_ACTOR_DURABLE_V1 | ATTO_ACTOR_HOTLOAD_V1);
    if (!(mask & ATTO_ACTOR_SUPERVISION_V1)) mask &= ~ATTO_ACTOR_HOTLOAD_V1;
    if (!(mask & ATTO_ACTOR_HOTLOAD_V1)) mask &= ~ATTO_ACTOR_MIGRATION_V1;
    if ((mask & r->required) != r->required) return ATTO_ABI_UNSUPPORTED;
    *selected = mask;
    return ATTO_ABI_OK;
}

static int valid_shape(const atto_actor_shape_v1 *shape, const atto_actor_image_v1 *image)
{
    if (!shape->fields || shape->count != image->field_count ||
        shape->schema != image->state_schema_id) return 0;
    for (uint32_t i=0; i<shape->count; ++i) {
        const atto_actor_field_v1 *f = &shape->fields[i];
        if (!f->id || (f->kind != ATTO_FIELD_I64_V1 && f->kind != ATTO_FIELD_BOOL_V1) ||
            (f->flags & ~ATTO_FIELD_CONSTANT_V1) || (!f->flags && f->initial) ||
            (f->kind == ATTO_FIELD_BOOL_V1 && f->initial > 1)) return 0;
        for (uint32_t j=0; j<i; ++j)
            if (f->id == shape->fields[j].id) return 0;
    }
    return 1;
}

atto_abi_status atto_actor_migrate_scalars_v1(
    const atto_actor_manifest_v1 *a, const atto_actor_manifest_v1 *b,
    uint32_t host, const atto_actor_shape_v1 *from, const atto_actor_shape_v1 *to,
    const uint64_t *values, uint32_t length, uint64_t *output, uint32_t capacity)
{
    atto_abi_status status=atto_actor_upgrade_v1(a,b,host);
    if (status == ATTO_ABI_OK) return ATTO_ABI_INCOMPATIBLE;
    if (status != ATTO_ABI_MIGRATION_REQUIRED) return status;
    if (!from || !to || !values || !output || length != from->count)
        return ATTO_ABI_INVALID;
    if (from->count > ATTO_SCALAR_LIMIT_V1 || to->count > ATTO_SCALAR_LIMIT_V1 ||
        capacity < to->count) return ATTO_ABI_LIMIT;
    if (!valid_shape(from,&a->image) || !valid_shape(to,&b->image))
        return ATTO_ABI_INVALID;

    /* Only slot numbers live in scratch. Validate the whole plan first. */
    uint16_t source[ATTO_SCALAR_LIMIT_V1];
    uint32_t carried=0;
    for (uint32_t i=0; i<to->count; ++i) {
        const atto_actor_field_v1 *dest=&to->fields[i];
        uint32_t j=0;
        while (j<from->count && from->fields[j].id != dest->id) ++j;
        if (from->schema == to->schema && (j!=i || j==from->count))
            return ATTO_ABI_INCOMPATIBLE;
        if (j==from->count) {
            if (!(dest->flags & ATTO_FIELD_CONSTANT_V1)) return ATTO_ABI_INCOMPATIBLE;
        } else {
            if (from->fields[j].kind != dest->kind) return ATTO_ABI_INCOMPATIBLE;
            if (dest->kind == ATTO_FIELD_BOOL_V1 && values[j]>1) return ATTO_ABI_INVALID;
            ++carried;
        }
        source[i]=(uint16_t)j;
    }
    if (carried != from->count) return ATTO_ABI_INCOMPATIBLE;
    for (uint32_t i=0; i<to->count; ++i)
        output[i]=source[i]==from->count ? to->fields[i].initial : values[source[i]];
    return ATTO_ABI_OK;
}
