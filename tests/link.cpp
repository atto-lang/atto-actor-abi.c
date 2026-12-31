#include <atto/actor_abi.h>
#include <type_traits>
static_assert(std::is_standard_layout_v<atto_actor_manifest_v1>);
static_assert(sizeof(atto_actor_manifest_v1)==152);
static_assert(std::is_standard_layout_v<atto_actor_image_export_v1>);
static_assert(sizeof(atto_actor_image_export_v1)==64);
int main() {
    return atto_actor_validate_v1(nullptr,0)!=ATTO_ABI_INVALID;
}
