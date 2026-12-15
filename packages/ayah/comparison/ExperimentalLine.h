#pragma once

#include <hb.h>

#include <string>
#include <string_view>
#include <vector>

namespace digitalkhatt::justify {

struct ExperimentalFit {
  int applied = 0;
  double glyphCost = 0, spaceCost = 0, stretchCost = 0, residual = 0;
  std::vector<int> stretchSites;
  std::vector<hb_feature_t> features;
  double cost() const { return glyphCost + spaceCost + stretchCost; }
};

double experimentalStretchCost(double naturalWidth, int targetWidth);
ExperimentalFit fitExperimentalCandidate(hb_font_t*, std::u16string, int, int, int, bool);

struct ExperimentalBreak {
  std::size_t start, end;  // Half-open UTF-16 range, excluding the breaking space.
  int capacity;            // Available width on this particular row.
  int naturalWidth;
  int width;               // Advance to request from the Experimental renderer.
  bool fallback;           // Unfillable single word or oversized unbreakable group.
  ExperimentalFit fit;
};

struct ExperimentalParagraph {
  bool startsOnNewLine = false;
  std::vector<ExperimentalBreak> lines;
  double cost = 0;
};

// One Madina paragraph with U+0020 word separators. Both widths are in font
// units. Pass the same width twice for a block, or zero first for no space.
ExperimentalParagraph breakExperimentalParagraph(hb_font_t* font, std::u16string_view text,
                                                 int firstWidth, int lineWidth, bool justifyLast = false,
                                                 bool spacesFirst = true);

}  // namespace digitalkhatt::justify
