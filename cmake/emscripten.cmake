# Locate both an activated emsdk and standalone installations (e.g. Homebrew).
find_program(DK_EM_CONFIG NAMES em-config em-config.bat REQUIRED)
execute_process(COMMAND "${DK_EM_CONFIG}" EMSCRIPTEN_ROOT
  OUTPUT_VARIABLE em_root OUTPUT_STRIP_TRAILING_WHITESPACE COMMAND_ERROR_IS_FATAL ANY)
include("${em_root}/cmake/Modules/Platform/Emscripten.cmake")
