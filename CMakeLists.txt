cmake_minimum_required(VERSION 3.24)
project(digitalkhatt_web LANGUAGES C CXX)

if(NOT EMSCRIPTEN)
  message(FATAL_ERROR "Use the emscripten or emscripten-ayah configure preset.")
endif()

option(DKAYAH_STANDALONE "Build only the Madina text component" OFF)
get_filename_component(siblings "${CMAKE_CURRENT_SOURCE_DIR}/.." ABSOLUTE)
set(DIGITALKHATT_ENGINE_SOURCE_DIR "${siblings}/libdigitalkhatt" CACHE PATH "Engine checkout")
set(DK_MADINA_DIR "${siblings}/madinafont" CACHE PATH "Madina font checkout")
set(DKAYAH_FONT_PROJECT "${DK_MADINA_DIR}/madina.mp" CACHE FILEPATH "Madina project for dk-text")
if(NOT EXISTS "${DIGITALKHATT_ENGINE_SOURCE_DIR}/lib/harfbuzz/harfbuzz/src/harfbuzz.cc")
  message(FATAL_ERROR "Clone libdigitalkhatt recursively, including its pinned HarfBuzz submodule.")
endif()
if(NOT EXISTS "${DK_MADINA_DIR}/madina.cpp")
  message(FATAL_ERROR "Set DK_MADINA_DIR to the madinafont checkout.")
endif()

# Use the same small engine and HarfBuzz configuration in both browser modules.
# These flags are scoped to this project, never the native workspace.
set(CMAKE_C_FLAGS_RELEASE "-Oz -flto -DNDEBUG")
set(CMAKE_CXX_FLAGS_RELEASE "-Oz -flto -DNDEBUG")
set(DIGITALKHATT_BUILD_WASM OFF)
if(NOT DKAYAH_STANDALONE)
  set(DIGITALKHATT_BUILD_WASM ON)
  set(DIGITALKHATTWASM_FONT_REGISTRY "${CMAKE_CURRENT_SOURCE_DIR}/packages/wasm/static-fonts.cpp")
endif()
if(CMAKE_HOST_APPLE)
  # Prefer current Homebrew tools to the older system parser generators.
  find_program(BISON_EXECUTABLE bison HINTS /opt/homebrew/opt/bison/bin /usr/local/opt/bison/bin)
  find_program(FLEX_EXECUTABLE flex HINTS /opt/homebrew/opt/flex/bin /usr/local/opt/flex/bin)
  find_path(FLEX_INCLUDE_DIR FlexLexer.h HINTS /opt/homebrew/opt/flex/include /usr/local/opt/flex/include
            NO_CMAKE_FIND_ROOT_PATH)
endif()
find_package(Python3 3.10 REQUIRED COMPONENTS Interpreter)
find_program(DK_WEB_TERSER terser HINTS "${EMSCRIPTEN_ROOT_PATH}/node_modules/.bin"
             NO_CMAKE_FIND_ROOT_PATH REQUIRED)
add_subdirectory("${DIGITALKHATT_ENGINE_SOURCE_DIR}" libdigitalkhatt)
target_compile_definitions(harfbuzz PUBLIC HB_NO_DRAW HB_NO_COLOR HB_NO_AAT)
# MPFont always requests double precision. Both web bundles can resolve
# MPLib's arithmetic calls at link time without changing the native build.
target_compile_definitions(mplib PRIVATE DIGITALKHATT_MPLIB_DOUBLE_ONLY)
include("${DIGITALKHATT_ENGINE_SOURCE_DIR}/wasm/BrowserModule.cmake")

get_target_property(resources digitalkhatt::otlayout DIGITALKHATT_RESOURCE_DIR)
function(dk_stage_runtime name module destination)
  add_custom_target(${name} ALL
    COMMAND "${Python3_EXECUTABLE}" "${CMAKE_CURRENT_FUNCTION_LIST_DIR}/tools/stage_wasm_assets.py"
      "$<TARGET_FILE:${module}>" "${resources}/metafont" "${destination}"
      --engine-tools "${DIGITALKHATT_ENGINE_SOURCE_DIR}/tools"
      "$<$<CONFIG:Release>:--terser=${DK_WEB_TERSER}>"
      --license "${DIGITALKHATT_ENGINE_SOURCE_DIR}/LICENSE" ${ARGN}
    DEPENDS ${module}
    COMMAND_EXPAND_LISTS VERBATIM)
endfunction()

add_subdirectory(packages/text-component)
if(NOT DKAYAH_STANDALONE)
  add_subdirectory(packages/wasm)
endif()
