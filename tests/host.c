#include <atto/actor.h>
#include <atto/actor_abi.h>
#include <stdio.h>
#define TEST(x) do { if(!(x)){fprintf(stderr,"host failure line %d\n",__LINE__);return 1;} } while(0)
#define OK(x) TEST((x)==ATTO_OK)

int main(void) {
    atto_system *sys;
    atto_actor_id id, receiver, sender;
    atto_turn_id turn;
    int32_t kind;
    int64_t value;
    atto_protocol *p[2];
    atto_actor_manifest_v1 old={
        1,sizeof old,ATTO_ACTOR_CORE_V1|ATTO_ACTOR_MESSAGE_V1|ATTO_ACTOR_STATE_V1|
        ATTO_ACTOR_HOTLOAD_V1|ATTO_ACTOR_SUPERVISION_V1|ATTO_ACTOR_POLYGLOT_V1|
        ATTO_ACTOR_MIGRATION_V1,0,1,2,3,0,0,0,{1},
        {ATTO_ACTOR_IMAGE_MAGIC_V1,1,1,2,3,0,4}
    }, next=old;
    next.image.field_count=2;
    next.image.state_schema_id=5;
    next.layout=6;
    next.artifact_sha256[0]=2;
    OK(atto_system_create(ATTO_ABI_MAJOR,"native",4096,&sys));
    for(unsigned i=0;i<2;i++){
        OK(atto_protocol_create(&p[i]));
        OK(atto_protocol_receives(p[i],"tick","unit"));
        OK(atto_protocol_state(p[i],i+1));
        OK(atto_protocol_field(p[i],"count","i64",0));
    }
    OK(atto_protocol_field(p[1],"limit","i64",8));
    OK(atto_actor_spawn(sys,"Counter","C",p[0],NULL,0,256,8,&id));
    OK(atto_send(sys,id,"tick",NULL,0));
    OK(atto_next_turn(sys,&turn));
    OK(atto_heap_set_i64(sys,turn,0,100));
    OK(atto_turn_end(sys,turn,ATTO_OK));
    OK(atto_send(sys,id,"tick",NULL,0));
    for(unsigned retry=0;retry<2;retry++){
        TEST(atto_actor_upgrade_v1(&old,&next,old.extensions)==ATTO_ABI_MIGRATION_REQUIRED);
        OK(atto_actor_upgrade(sys,id,p[1]));
        OK(atto_next_turn(sys,&turn));
        OK(atto_turn_info(sys,turn,&receiver,&sender,&kind));
        TEST(receiver==id && kind==ATTO_TURN_MIGRATE);
        OK(atto_heap_get_i64(sys,turn,0,&value));
        TEST(value==100);
        if(!retry) OK(atto_heap_set_i64(sys,turn,0,999));
        OK(atto_heap_set_i64(sys,turn,8,1000));
        OK(atto_turn_end(sys,turn,retry?ATTO_OK:ATTO_E_GUEST_FAULT));
    }
    OK(atto_next_turn(sys,&turn));
    OK(atto_turn_info(sys,turn,&receiver,&sender,&kind));
    TEST(receiver==id && kind==ATTO_TURN_MESSAGE);
    OK(atto_heap_get_i64(sys,turn,0,&value));
    TEST(value==100);
    OK(atto_heap_get_i64(sys,turn,8,&value));
    TEST(value==1000);
    OK(atto_turn_end(sys,turn,ATTO_OK));
    TEST(atto_next_turn(sys,&turn)==ATTO_IDLE);
    atto_protocol_destroy(p[0]);
    atto_protocol_destroy(p[1]);
    atto_system_destroy(sys);
    puts("PASS polyglot migration rollback, retry, queued mail and identity");
}
