#include "DurableCounterV1Guest.hpp"
#include "DurableScalarV1Guest.hpp"
#include <fstream>
#include <iostream>
#include <iterator>
#include <string>

static std::string read_source(const char* path){
    std::ifstream source(path);
    if(!source)throw std::runtime_error(path);
    return {std::istreambuf_iterator<char>(source), std::istreambuf_iterator<char>()};
}

int main(int argc, char** argv){
    if(argc!=3)return 2;
    try {
        auto transition=oreslang::emit_durable_counter_v1_ir(read_source(argv[1]));
        auto codec=oreslang::emit_durable_scalar_v1_ir(read_source(argv[2]));
        std::ofstream("codec.ll") << codec;
        std::ofstream("transition.ll") << transition;
    } catch(const std::invalid_argument& e){
        std::cerr << e.what() << '\n';
        return 1;
    }
}
