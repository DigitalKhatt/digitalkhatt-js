# Independent Madina component. The shared Mushaf build uses a separate target.
add_subdirectory(glyphtex EXCLUDE_FROM_ALL)
set_target_properties(glyphtex PROPERTIES POSITION_INDEPENDENT_CODE ON)
target_compile_options(glyphtex PRIVATE -fexceptions)
# Compile the Madina factory into this module. The shared Mushaf target
# continues to build madina_font as a dynamically loaded side module.
set(DKAYAH_FONT_PROJECT "${CMAKE_SOURCE_DIR}/madinafont/madina.mp" CACHE FILEPATH "Madina project for dk-text")
get_filename_component(madina_dir "${DKAYAH_FONT_PROJECT}" DIRECTORY)
if(NOT EXISTS "${madina_dir}/madina.cpp")
  set(madina_dir "${CMAKE_SOURCE_DIR}/madinafont")
endif()
add_executable(dkayahwasm shaper.cpp "${madina_dir}/madina.cpp" "${madina_dir}/shared.cpp")
target_compile_options(dkayahwasm PRIVATE -fexceptions)
target_compile_definitions(dkayahwasm PRIVATE HB_NO_PRAGMA_GCC_DIAGNOSTIC_ERROR COMPILING_DLL)
target_include_directories(dkayahwasm PRIVATE glyphtex/include)
target_link_libraries(dkayahwasm PRIVATE digitalkhatt::otlayout)
target_link_options(dkayahwasm PRIVATE --bind -sDISABLE_EXCEPTION_CATCHING=0
  -sALLOW_MEMORY_GROWTH=1 -sSTACK_SIZE=1048576 "-sEXPORTED_RUNTIME_METHODS=FS,getExceptionMessage"
  -sMODULARIZE=1 -sEXPORT_ES6=1 -sENVIRONMENT=web,worker $<$<CONFIG:Debug>:-g>)

get_target_property(resources digitalkhatt::otlayout DIGITALKHATT_RESOURCE_DIR)
if(DKAYAH_STANDALONE)
  find_program(DKAYAH_TERSER terser HINTS "${EMSCRIPTEN_ROOT_PATH}/node_modules/.bin"
    NO_CMAKE_FIND_ROOT_PATH REQUIRED)
  set(loader_options "$<$<CONFIG:Release>:--terser=${DKAYAH_TERSER}>")
endif()
add_custom_target(dkayah_web_assets
  COMMAND "${Python3_EXECUTABLE}" "${CMAKE_SOURCE_DIR}/tools/stage_wasm_assets.py"
    "$<TARGET_FILE:dkayahwasm>" "${resources}/metafont" "${CMAKE_CURRENT_SOURCE_DIR}/assets"
    --pack-sources --static-font "${DKAYAH_FONT_PROJECT}"
    ${loader_options}
    --license "${DIGITALKHATT_ENGINE_SOURCE_DIR}/LICENSE"
    --license "${DIGITALKHATT_ENGINE_SOURCE_DIR}/MPLib-NOTICES.txt"
  DEPENDS dkayahwasm
  COMMAND_EXPAND_LISTS
  VERBATIM)

option(DKAYAH_COMPARE "Include the C++ glyph planner and previous Experimental TeX for comparison" ON)
if(DKAYAH_COMPARE)
  target_link_libraries(dkayahwasm PRIVATE glyphtex)
  target_sources(dkayahwasm PRIVATE comparison/ExperimentalParagraph.cpp comparison/ExperimentalPasses.cpp)
  target_include_directories(dkayahwasm PRIVATE "${DIGITALKHATT_ENGINE_SOURCE_DIR}/engine/src/justify")
  target_compile_definitions(dkayahwasm PRIVATE DKAYAH_COMPARE)
endif()
