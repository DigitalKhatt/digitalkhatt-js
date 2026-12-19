// SPDX-License-Identifier: MIT
#pragma once
#include <glyphtex/planner.h>
#include <optional>

namespace glyphtex {
using Choices = std::vector<Choice>;
void validate(const Policy&);
Choices opportunities(const Policy&, std::span<const Base>, Shaper&, std::u16string_view window,
                      int natural, bool shrink = false);

struct Fit {
  Choices changes;
  int gain;
  double glyphCost, spaceCost;
};
double spacingCost(int remaining, int spaces, const Policy&);
std::optional<Fit> fitWords(std::span<const Choices>, int gap, int spaces, const Policy&, bool spacesFirst);
} // namespace glyphtex
