#include "DurableCounterV1Guest.hpp"
#include "DurableScalarV1Guest.hpp"
#include <fstream>
int main(){
    std::ofstream("codec.ll") << oreslang::emit_durable_scalar_v1_ir(
        "define durable actor Counter as state count: int = 0; state limit: int = 1000; end");
    std::ofstream("transition.ll") << oreslang::emit_durable_counter_v1_ir(
        "define durable actor Counter as state count: int = 0; "
        "receive(ActorMail<int> mail) -> void { self.count = self.count + mail.value; } end");
}
