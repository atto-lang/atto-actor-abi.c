#include <atto/actor_abi.h>
#include <stdio.h>
#include <stdlib.h>
#define CHECK(x) do { if (!(x)) { fprintf(stderr,"migration line %d\n",__LINE__); exit(1); } } while (0)
#define RUN() atto_actor_migrate_scalars_v1(&a,&b,a.extensions,&from,&to,values,length,out,capacity)
#define DENY(code) do { CHECK(RUN()==(code)); CHECK(out[0]==91 && out[1]==92 && out[2]==93); } while(0)

int main(void)
{
    atto_actor_manifest_v1 a={1,sizeof a,ATTO_ACTOR_KNOWN_V1,0,2,1,1,0,1,1,{1},
        {ATTO_ACTOR_IMAGE_MAGIC_V1,1,2,1,1,0,1}}, b=a;
    b.image.field_count=3;
    b.image.state_schema_id=b.snapshot_schema=b.layout=2;
    b.artifact_sha256[0]=2;
    atto_actor_field_v1 src[]={{11,ATTO_FIELD_I64_V1,0,0},{22,ATTO_FIELD_BOOL_V1,0,0}};
    atto_actor_field_v1 dst[]={src[1],{33,ATTO_FIELD_I64_V1,ATTO_FIELD_CONSTANT_V1,42},src[0]};
    atto_actor_shape_v1 from={1,2,src},to={2,3,dst};
    uint64_t values[]={UINT64_MAX,1},out[]={91,92,93};
    uint32_t capacity=3,length=2;
    b.capabilities=1; DENY(ATTO_ABI_ESCALATION); b.capabilities=0;
    b.image.protocol_id=2; DENY(ATTO_ABI_INCOMPATIBLE); b.image.protocol_id=1;
    capacity=2; DENY(ATTO_ABI_LIMIT); capacity=3;
    length=1; DENY(ATTO_ABI_INVALID); length=2;
    to.count=257; DENY(ATTO_ABI_LIMIT); to.count=3;
    to.schema=1; DENY(ATTO_ABI_INVALID);
    b.image.state_schema_id=1; DENY(ATTO_ABI_INCOMPATIBLE);
    b.image.state_schema_id=to.schema=2;
    src[1].id=11; DENY(ATTO_ABI_INVALID); src[1].id=22;
    dst[2].id=22; DENY(ATTO_ABI_INVALID);
    dst[2].id=0; DENY(ATTO_ABI_INVALID);
    dst[2].id=99; dst[2].flags=1; DENY(ATTO_ABI_INCOMPATIBLE);
    dst[2]=src[0];
    dst[2].kind=ATTO_FIELD_BOOL_V1; DENY(ATTO_ABI_INCOMPATIBLE); dst[2]=src[0];
    values[1]=2; DENY(ATTO_ABI_INVALID); values[1]=1;
    dst[1].flags=2; DENY(ATTO_ABI_INVALID);
    dst[1].flags=0; DENY(ATTO_ABI_INVALID);
    dst[1].initial=0; DENY(ATTO_ABI_INCOMPATIBLE);
    dst[1].flags=1; dst[1].kind=ATTO_FIELD_BOOL_V1;
    dst[1].initial=2; DENY(ATTO_ABI_INVALID);
    dst[1].initial=0;
    CHECK(RUN()==0 && out[0]==1 && out[1]==0 && out[2]==UINT64_MAX);
    dst[1].kind=ATTO_FIELD_I64_V1; dst[1].initial=42;
    dst[2].flags=1; dst[2].initial=3;
    CHECK(RUN()==0 && out[0]==1 && out[1]==42 && out[2]==UINT64_MAX);
    CHECK(values[0]==UINT64_MAX && values[1]==1);
    atto_actor_field_v1 fields[256];
    uint64_t input[255],result[256];
    for (unsigned i=0;i<255;i++) {
        fields[i]=(atto_actor_field_v1){i+1,ATTO_FIELD_I64_V1,0,0};
        input[i]=i;
    }
    fields[255]=(atto_actor_field_v1){256,ATTO_FIELD_BOOL_V1,ATTO_FIELD_CONSTANT_V1,1};
    a.image.field_count=from.count=255;
    b.image.field_count=to.count=256;
    from.fields=to.fields=fields;
    CHECK(atto_actor_migrate_scalars_v1(&a,&b,a.extensions,&from,&to,input,255,result,256)==0);
    for (unsigned i=0;i<255;i++) CHECK(result[i]==i);
    CHECK(result[255]==1);
    puts("PASS scalar migration, constant defaults, reorder and atomic rejection");
}
