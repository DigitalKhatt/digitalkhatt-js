add_subdirectory(glyphtex EXCLUDE_FROM_ALL)
set_target_properties(glyphtex PROPERTIES POSITION_INDEPENDENT_CODE ON)
target_compile_options(glyphtex PRIVATE -fexceptions)

# A data-only snapshot can use the plugin from the sibling Madina checkout.
get_filename_component(madina_dir "${DKAYAH_FONT_PROJECT}" DIRECTORY)
if(NOT EXISTS "${madina_dir}/madina.cpp")
  set(madina_dir "${DK_MADINA_DIR}")
endif()
add_executable(dkayahwasm core/shaper.cpp "${madina_dir}/madina.cpp" "${madina_dir}/shared.cpp")
digitalkhatt_browser_module(dkayahwasm)
dk_stage_runtime(dkayah_web_assets dkayahwasm "${CMAKE_CURRENT_SOURCE_DIR}/assets"
  --static-font "${DKAYAH_FONT_PROJECT}" --plugin-dir "${madina_dir}")
