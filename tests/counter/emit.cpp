#include "DurableCounterV1Guest.hpp"
#include "DurableScalarV1Guest.hpp"
#include <fstream>
#include <iterator>
#include <string>
static std::string read_source(const char* path){
    std::ifstream source(path);
    return {std::istreambuf_iterator<char>(source), std::istreambuf_iterator<char>()};
}
int main(){
    std::ofstream("codec.ll") << oreslang::emit_durable_scalar_v1_ir(
        read_source("scalar-checkpoint.atto"));
    std::ofstream("transition.ll") << oreslang::emit_durable_counter_v1_ir(
        read_source("scalar-counter.atto"));
}
