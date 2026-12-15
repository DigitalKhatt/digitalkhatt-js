#include "ExperimentalLine.h"

#include <algorithm>
#include <cmath>
#include <limits>
#include <stdexcept>
#include <utility>

#include "JustificationShaping.h"

namespace digitalkhatt::justify {
namespace {

struct Group {
  std::size_t start, end;
};

// Only a space can be discarded at a break. Keep an ayah number or sajda
// sign with the preceding word and a rub el hizb sign with the next word.
std::vector<Group> breakGroups(std::u16string_view text) {
  std::vector<Group> groups;
  for (auto start = text.find_first_not_of(u' '); start != text.npos;) {
    const auto end = std::min(text.find(u' ', start), text.size());
    if (!groups.empty() && (text[start] == u'\u06dd' || text[start] == u'\u06e9' ||
                            text[groups.back().end - 1] == u'\u06de' ||
                            text[groups.back().end - 1] == u'\u06dd')) {
      groups.back().end = end;
    } else {
      groups.push_back({start, end});
    }
    start = text.find_first_not_of(u' ', end);
  }
  return groups;
}

struct Path {
  std::size_t next = 0;
  std::size_t fallbacks = std::numeric_limits<std::size_t>::max();
  double cost = std::numeric_limits<double>::infinity();
  ExperimentalBreak line{};

  bool improves(std::size_t count, double score) const {
    return count < fallbacks || (count == fallbacks && score < cost);
  }
};

}  // namespace

ExperimentalParagraph breakExperimentalParagraph(hb_font_t* font, std::u16string_view text,
                                                 int firstWidth, int lineWidth, bool justifyLast, bool spacesFirst) {
  if (lineWidth <= 0 || firstWidth < 0 || firstWidth > lineWidth)
    throw std::invalid_argument("Expected 0 <= firstWidth <= lineWidth and lineWidth > 0");
  ExperimentalParagraph paragraph;
  const auto groups = breakGroups(text);
  if (groups.empty()) return paragraph;

  // Knuth–Plass with measured Madina demerits. After the first break all
  // suffixes have the same measure, so each boundary needs just one best path.
  const int spaceWidth = static_cast<int>(runtime::getWidth(u" ", font, {}));
  std::vector<Path> best(groups.size() + 1);
  best.back() = {groups.size(), 0, 0};
  std::vector<int> widths;
  for (std::size_t i = groups.size(); i-- > 0;) {
    const auto start = groups[i].start;
    int capacity = i == 0 ? firstWidth : lineWidth;
    const auto span = [&](std::size_t j) {
      return std::u16string(text.substr(start, groups[j].end - start));
    };
    widths.clear();
    for (std::size_t j = i; j < groups.size(); ++j) {
      // Madina word groups have positive advance. Shape the complete span
      // because the width of the previous word can change at a boundary.
      const int natural = static_cast<int>(runtime::getWidth(span(j), font, {}));
      if (j == i && natural > capacity && capacity < lineWidth) {
        paragraph.startsOnNewLine = true;
        capacity = lineWidth;
      }
      if (natural > capacity && j != i) break;
      widths.push_back(natural);
      if (natural > capacity) break;
    }

    // Try the fullest line first. Stretch alone is a lower bound on the
    // demerits, so many shorter candidates need no glyph trials at all.
    for (std::size_t j = i + widths.size(); j-- > i;) {
      const auto& tail = best[j + 1];
      const int natural = widths[j - i];
      const bool raggedLast = !justifyLast && j + 1 == groups.size();
      ExperimentalBreak line{start, groups[j].end, capacity, natural, natural, natural > capacity, {}};
      if (!raggedLast && natural < capacity) {
        const double bound = experimentalStretchCost(natural, capacity);
        if (!best[i].improves(tail.fallbacks, bound + tail.cost)) continue;
        auto fit = fitExperimentalCandidate(font, span(j), natural, spaceWidth, capacity, spacesFirst);
        if (fit.residual == 0) {
          line.width = capacity;
          line.fit = std::move(fit);
        } else {
          // A single word has no glue to absorb a discrete step's remainder.
          // Keep it intact at natural width if no fully justified path exists.
          line.fallback = true;
        }
      }
      const auto fallbacks = tail.fallbacks + line.fallback;
      const double cost = line.fit.cost() + tail.cost;
      if (best[i].improves(fallbacks, cost)) best[i] = {j + 1, fallbacks, cost, std::move(line)};
      if (best[i].fallbacks == 0 && best[i].cost == 0) break;
    }
  }
  paragraph.cost = best.front().cost;
  for (std::size_t i = 0; i < groups.size(); i = best[i].next)
    paragraph.lines.push_back(std::move(best[i].line));
  return paragraph;
}

}  // namespace digitalkhatt::justify
