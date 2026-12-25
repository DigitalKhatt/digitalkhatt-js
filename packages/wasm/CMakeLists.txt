include(FetchContent)

# Favor startup speed when LTO links the three-font reader. The shared engine
# objects remain size-optimized so the dk-text bundle stays identical.
target_compile_options(digitalkhattwasm PRIVATE $<$<CONFIG:Release>:-O3>)
target_link_options(digitalkhattwasm PRIVATE $<$<CONFIG:Release>:-O3>)

# The component-only preset never fetches these additional public font sources.
# Consume sources only. The projects' own CMake files build dynamic plugins.
function(dk_angular_font name directory)
  add_library(dk_web_${name} OBJECT "${directory}/${name}.cpp" "${directory}/shared.cpp")
  target_link_libraries(dk_web_${name} PRIVATE digitalkhatt::otlayout)
  target_compile_options(dk_web_${name} PRIVATE -fexceptions $<$<CONFIG:Release>:-O3>)
  target_compile_definitions(dk_web_${name} PRIVATE COMPILING_DLL HB_NO_PRAGMA_GCC_DIAGNOSTIC_ERROR
    font_create=${name}_create font_delete=${name}_delete)
  target_link_libraries(digitalkhattwasm PRIVATE dk_web_${name})
endfunction()

FetchContent_Declare(oldmadinafont
  GIT_REPOSITORY https://github.com/DigitalKhatt/oldmadinafont.git
  GIT_TAG e02dce9b00aba59f1c280602862b81923f64b308
  SOURCE_SUBDIR source-only)
FetchContent_Declare(indopakfont
  GIT_REPOSITORY https://github.com/DigitalKhatt/indopakfont.git
  GIT_TAG 47b687c3ca6037243d5bc28a3f4b2f83d30ee7e4
  SOURCE_SUBDIR source-only)
FetchContent_MakeAvailable(oldmadinafont indopakfont)

dk_angular_font(madina "${DK_MADINA_DIR}")
dk_angular_font(oldmadina "${oldmadinafont_SOURCE_DIR}")
dk_angular_font(indopak "${indopakfont_SOURCE_DIR}")
set(DIGITALKHATT_WASM_ASSET_DIR "${CMAKE_CURRENT_SOURCE_DIR}/assets" CACHE PATH "Angular runtime assets")
dk_stage_runtime(digitalkhatt_web_assets digitalkhattwasm "${DIGITALKHATT_WASM_ASSET_DIR}"
  --license "${DIGITALKHATT_ENGINE_SOURCE_DIR}/MPLib-NOTICES.txt"
  --static-font "${DK_MADINA_DIR}/madina.mp"
  --static-font "${oldmadinafont_SOURCE_DIR}/oldmadina.mp"
  --static-font "${indopakfont_SOURCE_DIR}/indopak.mp")
