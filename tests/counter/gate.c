/* Test-only bridge. Fixed little-endian input, never a cast from guest bytes. */
#include <atto/actor_abi.h>
#include <stdio.h>
#include <string.h>

static uint64_t word(const uint8_t *p)
{
    uint64_t x = 0;
    for (unsigned i=8; i; --i) x = (x << 8) | p[i-1];
    return x;
}

static atto_actor_manifest_v1 manifest(unsigned n, const uint8_t *digest)
{
    const uint64_t schema = n==1 ? UINT64_C(0x46ec970556cc8237) : UINT64_C(0x46fd449a4e6cedf0);
    atto_actor_manifest_v1 m = {
        1,sizeof m,ATTO_ACTOR_CORE_V1|ATTO_ACTOR_STATE_V1|ATTO_ACTOR_MESSAGE_V1|
        ATTO_ACTOR_SUPERVISION_V1|ATTO_ACTOR_HOTLOAD_V1|ATTO_ACTOR_MIGRATION_V1|
        ATTO_ACTOR_DURABLE_V1,0,1,1,n,0,schema,1,{0},
        {ATTO_ACTOR_IMAGE_MAGIC_V1,1,n,schema,1,0,1}
    };
    memcpy(m.artifact_sha256,digest,32);
    return m;
}

int main(void)
{
    uint8_t frame[160];
    size_t len=fread(frame,1,sizeof frame,stdin);
    if (ferror(stdin)) return 1;
    if (len==81 && frame[0]==0) {
        atto_actor_manifest_v1 a=manifest(1,frame+1), b=manifest(2,frame+33);
        const atto_actor_field_v1 fields[]={
            {1,ATTO_FIELD_I64_V1,0,0},
            {2,ATTO_FIELD_I64_V1,ATTO_FIELD_CONSTANT_V1,word(frame+73)}
        };
        const atto_actor_shape_v1 from={a.image.state_schema_id,1,fields};
        const atto_actor_shape_v1 to={b.image.state_schema_id,2,fields};
        uint64_t count=word(frame+65), out[2];
        if (atto_actor_migrate_scalars_v1(&a,&b,a.extensions,&from,&to,&count,1,out,2))
            return 1;
        uint8_t bytes[16];
        for (unsigned i=0;i<16;i++) bytes[i]=(uint8_t)(out[i/8]>>(8*(i%8)));
        return fwrite(bytes,1,16,stdout)!=16 || fflush(stdout)!=0;
    }
    /* generation, digest, expected and proposed epoch/revision/generation/request,
       ATTOST01 bytes, i64 reply */
    if (len<1 || (frame[0]<1 || frame[0]>14)) return 1;
    unsigned size=frame[0]==1 ? 36 : 45;
    if (len!=97+size+8) return 1;
    atto_actor_manifest_v1 m=manifest(frame[0]==1 ? 1 : 2,frame+1);
    if (frame[0]==3) m.target=2;
    if (frame[0]==5) m.target=3;
    if (frame[0]==7) m.target=4;
    if (frame[0]==9) m.target=5;
    if (frame[0]==11) m.target=6;
    if (frame[0]==12) m.target=7;
    if (frame[0]==14) m.target=8;
    atto_actor_fence_v1 f={1,1,1,word(frame+33),word(frame+41),word(frame+49),word(frame+57)};
    const uint8_t *state=frame+97;
    atto_actor_proposal_v1 p={
        {1,1,1,word(frame+65),word(frame+73),word(frame+81),word(frame+89)},
        word(state+9),1,{state,size},{state+size,8},{NULL,0}
    };
    if (f.generation!=frame[0] || word(state+20)!=word(state+size)) return 1;
    return atto_actor_check_proposal_v1(&m,&f,&p,53)!=ATTO_ABI_OK;
}
