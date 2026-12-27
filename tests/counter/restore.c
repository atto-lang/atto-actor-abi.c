#include <stdint.h>
#include <stdio.h>
#include <string.h>

extern int64_t atto_scalar_decode_v1(const void *,int64_t,void *,int64_t);
extern int64_t atto_scalar_encode_v1(const void *,int64_t,void *,int64_t);
extern int64_t atto_durable_transition_v1(int64_t,int64_t,int64_t);
int main(void){
    uint8_t state[46], encoded[45];
    int64_t fields[2]={0,0};
    if (fread(state,1,46,stdin)!=45 || ferror(stdin)) return 1;
    if (atto_scalar_decode_v1(state,45,fields,2)!=2 ||
        fields[0]!=200 || fields[1]!=1000) return 2;
    if (atto_durable_transition_v1(fields[0],2,0)!=200 ||
        atto_durable_transition_v1(fields[0],1,1)!=201) return 3;
    if (atto_scalar_encode_v1(fields,2,encoded,45)!=45 ||
        memcmp(encoded,state,45)) return 4;
    for(unsigned i=0;i<45;i++){
        state[i]^=1;
        if(atto_scalar_decode_v1(state,45,fields,2)!=-1) return 5;
        state[i]^=1;
    }
    puts("PASS native LLVM restore, read, speculative increment, 45 corruptions");
}
