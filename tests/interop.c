/* Optional integration test with both existing host SDKs on the include path. */
#include <atto/actor.h>
#include <atto_image.h>
#include <atto/actor_abi.h>
#include <stddef.h>
#include <string.h>
_Static_assert(ATTO_ABI_MAJOR == 1, "polyglot host version");
_Static_assert(sizeof(atto_actor_id)==8, "polyglot actor ID");
_Static_assert(sizeof(atto_actor_image_v1)==sizeof(atto_image_descriptor_v1),"image");
#define OFFSET(x) _Static_assert(offsetof(atto_actor_image_v1,x)==offsetof(atto_image_descriptor_v1,x),#x)
OFFSET(magic); OFFSET(abi_version); OFFSET(field_count); OFFSET(state_schema_id);
OFFSET(protocol_id); OFFSET(flags); OFFSET(supervisor_protocol_id);
_Static_assert(sizeof(atto_actor_image_export_v1)==sizeof(atto_image_export_v1),"export");
_Static_assert(offsetof(atto_actor_image_export_v1,slot_capacity)==
               offsetof(atto_image_export_v1,slot_capacity),"slot_capacity");
int main(void)
{
    atto_actor_manifest_v1 a={
        1,sizeof a,ATTO_ACTOR_CORE_V1|ATTO_ACTOR_MESSAGE_V1|ATTO_ACTOR_STATE_V1|
        ATTO_ACTOR_HOTLOAD_V1|ATTO_ACTOR_SUPERVISION_V1,0,1,2,3,0,0,0,{1},
        {ATTO_ACTOR_IMAGE_MAGIC_V1,1,1,2,3,0,4}
    };
    atto_image_descriptor_v1 stable, next;
    memcpy(&stable,&a.image,sizeof stable);
    if (atto_image_validate_v1(&stable)!=ATTO_IMAGE_OK) return 1;
    for (unsigned mask=0;mask<32;mask++) {
        atto_actor_manifest_v1 b=a;
        b.image.field_count+=mask&1;
        b.image.state_schema_id+=mask&2;
        b.image.protocol_id+=mask&4;
        b.image.supervisor_protocol_id+=mask&8;
        b.image.flags=(mask>>4)&1;
        memcpy(&next,&b.image,sizeof next);
        if ((atto_image_compatible_v1(&stable,&next)==ATTO_IMAGE_OK) !=
            (atto_actor_upgrade_v1(&a,&b,ATTO_ACTOR_KNOWN_V1)==ATTO_ABI_OK)) return 2;
    }
    return 0;
}
