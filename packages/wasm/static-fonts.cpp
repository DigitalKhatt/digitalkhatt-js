#include "OtLayout.h"

#include <filesystem>
#include <stdexcept>

// Each project's shared.cpp exports the same C ABI. The three factories
// receive unique names at compile time and share one copy of the engine.
extern "C" Automedina* madina_create(OtLayout*, MPFont*, bool);
extern "C" Automedina* oldmadina_create(OtLayout*, MPFont*, bool);
extern "C" Automedina* indopak_create(OtLayout*, MPFont*, bool);

OtLayout::FontFactory webFontFactory(const std::string& project) {
  const auto name = std::filesystem::path(project).stem();
  if (name == "madina") return madina_create;
  if (name == "oldmadina") return oldmadina_create;
  if (name == "indopak") return indopak_create;
  throw std::invalid_argument("Unknown statically linked font: " + project);
}
