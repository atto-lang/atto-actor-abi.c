/* Restricted native worker. The broker alone owns the database. */
#include <stdint.h>
#include <stdio.h>

extern int64_t atto_scalar_decode_v1(const void *,int64_t,void *,int64_t);
extern int64_t atto_scalar_encode_v1(const void *,int64_t,void *,int64_t);
extern int64_t atto_durable_transition_v1(int64_t,int64_t,int64_t);

int main(void)
{
    uint8_t input[54], output[45];
    int64_t fields[2];
    if (fread(input,1,sizeof input,stdin)!=53 || ferror(stdin)) return 1;
    if (atto_scalar_decode_v1(input,45,fields,2)!=2) return 2;
    uint64_t delta=0;
    for (unsigned i=53;i>45;--i) delta=(delta<<8)|input[i-1];
    if (delta>INT64_MAX) return 3;
    /* Zero is a read-only preflight. Updates require positive deltas. */
    fields[0]=atto_durable_transition_v1(fields[0],delta?1:2,(int64_t)delta);
    if (fields[0]<0 || atto_scalar_encode_v1(fields,2,output,45)!=45) return 4;
    return fwrite(output,1,45,stdout)!=45 || fflush(stdout)!=0;
}
