// SPDX-License-Identifier: MIT
#pragma once

#include <array>
#include <compare>
#include <map>
#include <limits>
#include <memory>
#include <span>
#include <string>
#include <string_view>
#include <vector>

namespace glyphtex {

struct Rule {
  std::string id;
  // Exact glyph names in reading order. One slot for an alternate, two for a join.
  std::vector<std::vector<std::string>> match;
  std::map<std::string, std::string> replace;
  std::vector<double> steps;
  double ratio = 1;
  std::array<double, 3> cost{}; // opening, linear, quadratic
  bool shrink = false;
};

struct Policy {
  double nuqta = 0, spaceAllowance = 0, spaceWeight = 0, stretchWeight = 0;
  double sameSubword = 0, otherSubword = 0;
  std::vector<Rule> rules;
  double maxExtraSpace = std::numeric_limits<double>::max();
  double maxShrink = 0;
};

struct Base {
  std::string name;
  unsigned cluster;
  double left = 0, right = 0;
  auto operator<=>(const Base&) const = default;
};

struct Edit {
  unsigned cluster;
  std::string from, to;
  double left, right;
  auto operator<=>(const Edit&) const = default;
};

// All clusters are UTF-16 offsets relative to the supplied text. Widths are
// integer font units (1000/em). The shaper must outlive its planner.
struct Shaper {
  virtual ~Shaper() = default;
  // Positioned advance, or -1 for an unavailable edit.
  virtual int width(std::u16string_view text, std::span<const Edit> edits) = 0;
  // Post-substitution bases in reading order, omitting marks.
  virtual std::vector<Base> inspect(std::u16string_view text) = 0;
};

struct Choice {
  std::string rule;
  unsigned word = 0, subword = 0;
  double step, length, cost, contextCost;
  int gain;
  std::vector<Edit> edits;
};

struct Line {
  size_t start = 0, end = 0;
  int capacity = 0, naturalWidth = 0, width = 0, extraSpace = 0;
  double stretchCost = 0, glyphCost = 0, spaceCost = 0;
  bool fallback = false;
  std::vector<Choice> changes;
  double cost() const { return glyphCost + spaceCost + stretchCost; }
};

struct Paragraph {
  std::vector<Line> lines;
  bool startsOnNewLine = false;
  double cost = 0;
};

class Planner {
public:
  // One policy and one stable shaping context per cache. Construct a new
  // planner when either changes. Reuse it across paragraphs and resizes.
  Planner(Shaper&, Policy);
  ~Planner();
  Paragraph plan(std::u16string_view text, int firstWidth, int lineWidth,
                 bool justifyLast = false, bool spacesFirst = false);

private:
  struct Impl;
  std::unique_ptr<Impl> impl;
};

} // namespace glyphtex
