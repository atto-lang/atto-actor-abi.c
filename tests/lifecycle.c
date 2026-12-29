/* Bounded safety model of one serialized durable actor and one delayed
 * proposal. Explore all interleavings to a fixed point. Two requests carry
 * deltas 1 and 2. Every epoch transition either reactivates the same image
 * or advances its generation. The trusted generation table fixes each digest.
 * A crash loses pending work. Atomic store commit and durable receipts are
 * assumptions. No scheduler, physical disk, distributed or liveness proof. */
#include <stdio.h>
#include <stdlib.h>

enum { EPOCHS=3, MAX_STATES=2048 };
typedef struct {
    unsigned epoch, gen, rev, value;
    unsigned reply[2], outbox;
    unsigned pending, observed_epoch, observed_gen, observed_rev;
} State;
enum Fault { GOOD, NO_EPOCH, NO_GEN, NO_REV, REPLAY_FIRST,
             DOUBLE_COMMIT, WRONG_REPLY, ACCEPT_CONFLICT, TORN_COMMIT, REUSE_EPOCH };
static State states[MAX_STATES];
static unsigned count;
static enum Fault fault;
static unsigned steps, stale, replay, conflict, crashes, resumes, moves;

static int equal(State a, State b) {
    return a.epoch==b.epoch && a.gen==b.gen && a.rev==b.rev &&
        a.value==b.value && a.reply[0]==b.reply[0] && a.reply[1]==b.reply[1] &&
        a.outbox==b.outbox && a.pending==b.pending &&
        a.observed_epoch==b.observed_epoch && a.observed_gen==b.observed_gen &&
        a.observed_rev==b.observed_rev;
}

static int visit(State s) {
    ++steps;
    unsigned mask=(s.reply[0]?1u:0u)|(s.reply[1]?2u:0u);
    if (s.gen>s.epoch || s.epoch>=EPOCHS || s.value!=mask || s.outbox!=mask ||
        s.rev!=((mask&1u)+(mask>>1))) return 0;
    /* With both receipts present either serialization is legal. */
    if (mask==3 && !((s.reply[0]==1 && s.reply[1]==3) ||
                     (s.reply[0]==3 && s.reply[1]==2))) return 0;
    if (mask!=3 && (s.reply[0]|s.reply[1])!=mask) return 0;
    for (unsigned i=0;i<count;i++) if (equal(states[i],s)) return 1;
    if (count==MAX_STATES) { fputs("model capacity exceeded\n",stderr); exit(2); }
    states[count++]=s;
    return 1;
}
static State clear(State s) {
    s.pending=s.observed_epoch=s.observed_gen=s.observed_rev=0;
    return s;
}
static int owns(State s,unsigned epoch,unsigned gen) {
    return (fault==NO_EPOCH || s.epoch==epoch) && (fault==NO_GEN || s.gen==gen);
}
enum Decision { DENY, CONFLICT, REPLAY, EXECUTE };
static enum Decision admit(State s, unsigned e, unsigned g, unsigned id,
                            unsigned delta, unsigned *reply) {
    if (fault!=REPLAY_FIRST && !owns(s,e,g)) return DENY;
    if (s.reply[id] && fault!=DOUBLE_COMMIT) {
        if (delta!=id+1 && fault!=ACCEPT_CONFLICT) return CONFLICT;
        *reply=fault==WRONG_REPLY?s.value:s.reply[id];
        return REPLAY;
    }
    if (!owns(s,e,g)) return DENY;
    return EXECUTE;
}
/* A separate owner may still hold a proposal predating the current turn. */
static int commit(State s,unsigned id) {
    s.value+=id+1;
    ++s.rev;
    s.reply[id]=s.value;
    if (fault!=TORN_COMMIT) s.outbox|=1u<<id;
    return visit(s);
}
static int explore(enum Fault f) {
    fault=f;
    count=steps=stale=replay=conflict=crashes=resumes=moves=0;
    if (!visit((State){0})) return 0;
    for (unsigned i=0;i<count;i++) {
        State s=states[i], empty=clear(s);
        /* Lose a turn before commit or a reply after commit. */
        ++crashes;
        if (!visit(empty)) return 0;
        if (s.epoch+1<EPOCHS) for(unsigned move=0;move<2;move++) {
            State next=s;
            next.gen+=move;
            if (fault!=REUSE_EPOCH || move) ++next.epoch;
            if (next.epoch<=s.epoch) return 0;
            if (move) ++moves; else ++resumes;
            if (!visit(next)) return 0;
        }
        if (s.pending) {
            unsigned id=s.pending-1;
            int allowed=owns(s,s.observed_epoch,s.observed_gen) &&
                (fault==NO_REV || s.rev==s.observed_rev);
            if (allowed) {
                if (s.observed_epoch!=s.epoch || s.observed_gen!=s.gen ||
                    s.observed_rev!=s.rev || s.reply[id]) return 0;
                if (!commit(empty,id)) return 0;
            } else ++stale;
        }
        for(unsigned id=0;id<2;id++) {
            unsigned reply=0;
            /* Stale handles plus independent generation substitution. */
            for(unsigned e=0;e<=s.epoch;e++) for(unsigned g=0;g<=s.epoch;g++) {
                if (s.epoch==e && s.gen==g) continue;
                if (admit(s,e,g,id,id+1,&reply)!=DENY) return 0;
                ++stale;
            }
            enum Decision d=admit(s,s.epoch,s.gen,id,id+1,&reply);
            if (s.reply[id]) {
                ++replay;
                if (d!=REPLAY || reply!=s.reply[id]) return 0;
                ++conflict;
                if (admit(s,s.epoch,s.gen,id,id+2,&reply)!=CONFLICT) return 0;
            } else {
                if (d!=EXECUTE || !commit(s,id)) return 0;
                if (!s.pending) {
                    State next=s;
                    next.pending=id+1;
                    next.observed_epoch=s.epoch;
                    next.observed_gen=s.gen;
                    next.observed_rev=s.rev;
                    if (!visit(next)) return 0;
                }
            }
        }
    }
    return 1;
}
int main(void) {
    if (!explore(GOOD) || !stale || !replay || !conflict ||
        !crashes || !resumes || !moves) return 1;
    printf("states=%u visits=%u stale=%u replay=%u conflicts=%u crashes=%u reactivations=%u moves=%u\n",
        count,steps,stale,replay,conflict,crashes,resumes,moves);
    for (int i=NO_EPOCH;i<=REUSE_EPOCH;i++) {
        if (explore((enum Fault)i)) {
            fprintf(stderr,"mutation %d survived\n",i);
            return 1;
        }
    }
    puts("PASS bounded lifecycle and 9 negative controls");
    return 0;
}
