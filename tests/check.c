#include <atto/actor_abi.h>
#include <stdio.h>
#include <stdlib.h>
#define CHECK(x) do { if (!(x)) { fprintf(stderr,"line %d: %s\n",__LINE__,#x); exit(1); } } while (0)
#define HOST ATTO_ACTOR_KNOWN_V1
#define CHANGE(field,value,status) do { b=a; b.field=(value); CHECK(atto_actor_upgrade_v1(&a,&b,HOST)==(status)); } while (0)
#define STALE(field) do { p.fence=f; ++p.fence.field; CHECK(TEST(3)==ATTO_ABI_STALE); } while (0)
#define TEST(n) atto_actor_check_proposal_v1(&a,&f,&p,(n))

/* Independent v1.0 table from atto-common-source#521. Numeric positions
 * deliberately detect accidental renumbering of the public constants. */
static void check_negotiation(void)
{
    static const uint32_t needs[10] = {
        0u, /* core */
        0u, /* message */
        0u, /* state */
        0u, /* polyglot */
        262u, /* hotload */
        16u, /* migration */
        6u, /* durable */
        2u, /* proxy */
        0u, /* supervision */
        0u, /* capability */
    };
    atto_actor_version_v1 available[10];
    atto_actor_requirements_v1 req = {0};
    for (unsigned i=0; i<10; ++i)
        available[i]=req.version[i]=(atto_actor_version_v1){1,0};
    unsigned cases=0;
    for (unsigned assignment=0; assignment<19683; ++assignment) {
        unsigned digits=assignment;
        req.required=1;
        req.optional=0;
        for (unsigned i=1; i<10; ++i, digits/=3) {
            if (digits%3==1) req.required |= 1u<<i;
            if (digits%3==2) req.optional |= 1u<<i;
        }
        /* Complete host, then each extension absent in isolation. */
        for (unsigned missing=0; missing<=10; ++missing) {
            uint32_t remaining=(req.required | req.optional) & ~(1u<<missing);
            uint32_t closure=0, before;
            do {
                before=closure;
                for (unsigned i=0; i<10; ++i)
                    if ((remaining & (1u<<i)) && (needs[i] & closure)==needs[i])
                        closure |= 1u<<i;
            } while (closure!=before);
            if (missing<10) available[missing].major=0;
            uint32_t result=UINT32_MAX;
            atto_abi_status status=atto_actor_negotiate_v1(&req,available,&result);
            if ((closure & req.required)==req.required)
                CHECK(status==ATTO_ABI_OK && result==closure);
            else
                CHECK(status==ATTO_ABI_UNSUPPORTED && result==0);
            if (missing<10) available[missing].major=1;
            ++cases;
        }
    }
    CHECK(cases==216513);
    puts("PASS 216513 extension negotiation cases");
}

int main(void)
{
    check_negotiation();
    atto_actor_version_v1 host[10]={{1,2},{1,0},{1,0}};
    atto_actor_requirements_v1 r={1, 2|4|128|2048, {{1,1},{1,1},{1,0}}};
    r.version[7].major=1;
    host[7].major=1;
    uint32_t selected=99;
    CHECK(atto_actor_negotiate_v1(&r,host,&selected)==0 && selected==5);
    r.version[1].minor=0;
    CHECK(atto_actor_negotiate_v1(&r,host,&selected)==0 && selected==135);
    r.version[0].major=2;
    CHECK(atto_actor_negotiate_v1(&r,host,&selected)==ATTO_ABI_UNSUPPORTED && !selected);
    r.required |= 2048;
    CHECK(atto_actor_negotiate_v1(&r,host,&selected)==ATTO_ABI_INVALID);
    r.optional &= ~2048u;
    CHECK(atto_actor_negotiate_v1(&r,host,&selected)==ATTO_ABI_UNSUPPORTED);
    atto_actor_manifest_v1 a = {
        1, sizeof a, HOST, 0, 1, 2, 3, 5, 7, 8, {1},
        {ATTO_ACTOR_IMAGE_MAGIC_V1,1,2,3,4,0,5}
    }, b;
    CHECK(atto_actor_validate_v1(NULL,HOST)==ATTO_ABI_INVALID);
    CHECK(atto_actor_validate_v1(&a,HOST-1)==ATTO_ABI_UNSUPPORTED);
    CHANGE(version,2,ATTO_ABI_INVALID);
    CHANGE(size,151,ATTO_ABI_INVALID);
    CHANGE(reserved,1,ATTO_ABI_INVALID);
    CHANGE(extensions,HOST | (1u<<30),ATTO_ABI_UNSUPPORTED);
    CHANGE(artifact_sha256[0],0,ATTO_ABI_INVALID);
    CHANGE(artifact_sha256[0],2,ATTO_ABI_OK);
    CHANGE(image.magic,0,ATTO_ABI_INVALID);
    CHANGE(image.abi_version,2,ATTO_ABI_INVALID);
    CHANGE(image.flags,1,ATTO_ABI_UNSUPPORTED);
    CHANGE(image.field_count,4097,ATTO_ABI_INVALID);
    CHANGE(actor_type,3,ATTO_ABI_INCOMPATIBLE);
    CHANGE(target,3,ATTO_ABI_INCOMPATIBLE);
    CHANGE(image.protocol_id,7,ATTO_ABI_INCOMPATIBLE);
    CHANGE(image.supervisor_protocol_id,9,ATTO_ABI_INCOMPATIBLE);
    CHANGE(reply_schema,9,ATTO_ABI_INCOMPATIBLE);
    CHANGE(snapshot_schema,9,ATTO_ABI_MIGRATION_REQUIRED);
    CHANGE(layout,9,ATTO_ABI_MIGRATION_REQUIRED);
    CHANGE(image.field_count,3,ATTO_ABI_MIGRATION_REQUIRED);
    CHANGE(image.state_schema_id,8,ATTO_ABI_MIGRATION_REQUIRED);
    for (unsigned old=0; old<256; ++old) {
        a.capabilities=old;
        for (unsigned next=0; next<256; ++next)
            CHANGE(capabilities,next,(next & ~old) ? ATTO_ABI_ESCALATION : ATTO_ABI_OK);
    }
    a.extensions &= ~ATTO_ACTOR_MIGRATION_V1;
    CHANGE(layout,9,ATTO_ABI_INCOMPATIBLE);
    atto_actor_fence_v1 f={1,2,3,4,0,6,7};
    uint8_t byte=0;
    atto_actor_proposal_v1 p={f,7,8,{&byte,1},{&byte,1},{&byte,1}};
    CHECK(TEST(3)==ATTO_ABI_OK);
    CHECK(TEST(2)==ATTO_ABI_LIMIT);
    STALE(tenant); STALE(namespace_id); STALE(actor); STALE(epoch);
    STALE(revision); STALE(generation); STALE(request);
    p.fence=f;
    ++p.reply_schema;
    CHECK(TEST(3)==ATTO_ABI_INCOMPATIBLE);
    --p.reply_schema;
    p.effects.data=NULL;
    CHECK(TEST(3)==ATTO_ABI_INVALID);
    p.effects.length=0;
    p.snapshot.length=UINT32_MAX;
    CHECK(TEST(UINT32_MAX)==ATTO_ABI_LIMIT);
    p.snapshot.length=1;
    CHECK(TEST(2)==ATTO_ABI_OK);
    f.revision=p.fence.revision=UINT64_MAX;
    CHECK(TEST(3)==ATTO_ABI_LIMIT);
    a.extensions=ATTO_ACTOR_CORE_V1;
    a.image=(atto_actor_image_v1){ATTO_ACTOR_IMAGE_MAGIC_V1,1,0,0,0,0,0};
    a.capabilities=a.layout=a.snapshot_schema=a.reply_schema=0;
    CHECK(atto_actor_validate_v1(&a,1)==ATTO_ABI_OK);
    CHECK(TEST(3)==ATTO_ABI_UNSUPPORTED);
    puts("PASS manifest, 65536 capability pairs, fenced durable proposals, core");
}
