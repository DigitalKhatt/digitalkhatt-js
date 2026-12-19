// SPDX-License-Identifier: MIT
#include "../src/fit.h"
#include <cmath>
#include <stdexcept>

using namespace glyphtex;

namespace {
void check(bool condition, const char* message) {
  if (!condition) throw std::runtime_error(message);
}

template<class F>
void rejects(F fn) {
  try { fn(); }
  catch (const std::invalid_argument&) { return; }
  throw std::runtime_error("Expected invalid input to be rejected");
}

struct Synthetic : Shaper {
  bool unavailable = false;
  int width(std::u16string_view, std::span<const Edit> edits) override {
    if (unavailable) return -1;
    double length = 0;
    for (const auto& e : edits) length += e.left + e.right;
    return length ? int(std::round(length * 123.2)) : 200;
  }
  std::vector<Base> inspect(std::u16string_view) override { return {}; }
};

void testRules() {
  Policy p{123.2, 150, 4, 1.5, 2, 0.6, {
    {"join", {{"meem.init", "meem.medi"}, {"alef.fina"}}, {}, {0.5, 1}, 0.5, {0.35, 0.60, 0.20}},
    {"tail", {{"noon.fina.afterbeh"}}, {{"noon.fina.afterbeh", "noon.fina.expa.afterbeh"}},
      {0}, 1, {0.65, 0.65, 0.20}}
  }};
  validate(p);
  Synthetic shaper;
  const auto find = [&](std::vector<Base> bases) { return opportunities(p, bases, shaper, u"", 0); };
  const Base first{"meem.init", 1}, second{"alef.fina", 6};
  auto choices = find({first, second});
  check(choices.size() == 2 && choices[0].edits.size() == 2, "A join requires both endpoints");
  const auto& e = choices[0].edits;
  check(e[0].cluster == 1 && e[0].left == .5 && !e[0].right &&
        e[1].cluster == 6 && !e[1].left && e[1].right == .25, "Axis ratio and clusters across marks");
  check(choices[1].gain > choices[0].gain && choices[1].cost > choices[0].cost, "Measured length cost");
  check(find({first}).empty() && find({first, {"alef.fina.lamalef", 6}}).empty(), "Exact glyph identities");
  shaper.unavailable = true;
  check(find({first, second}).empty(), "Reject unavailable edits");
  shaper.unavailable = false;
  const auto alternate = find({{"noon.fina.afterbeh", 3}}).at(0);
  check(alternate.step == 0 && alternate.edits[0].to == "noon.fina.expa.afterbeh" &&
        alternate.length == 200 / p.nuqta &&
        alternate.cost == .65 + .65 * alternate.length + .2 * (alternate.length * alternate.length),
        "Charge substitutions even without axis extension");
  const auto same = find({{"behshape.init", 0, 1}, {"meem.medi", 1}, second}).at(0);
  const auto other = find({{"alef.isol.expa", 0}, first, second}).at(0);
  check(same.contextCost == p.sameSubword && other.contextCost == p.otherSubword &&
        same.cost > other.cost && other.cost > choices[0].cost && other.subword == 1, "Joining context");
  p.rules[0].cost[1] = -1;
  rejects([&] { Planner invalid(shaper, p); });
}

void testFit() {
  const Policy p{123.2, 150, 4, 1.5, 2, 0.6, {}};
  Choice a{}, b{};
  a.gain = b.gain = 150;
  a.cost = 1;
  b.cost = 2;
  b.subword = 1;
  std::vector<Choices> words{{a,b}};
  check(!fitWords(words, 300, 0, p, false), "At most one choice across a word's subwords");
  check(fitWords(words, 150, 1, p, false)->glyphCost == 1, "Cheapest choice wins");
  check(fitWords(words, 150, 1, p, true)->changes.empty(), "Reserve spaces first");
  words.push_back({b});
  check(fitWords(words, 300, 0, p, false)->glyphCost == 3, "Combine actions on separate words");
  words[0][0].cost = words[0][1].cost = words[1][0].cost = 6;
  check(fitWords(words, 150, 1, p, false)->changes.empty(), "Spacing competes with glyphs");
  a.gain = -31;
  b.gain = -62;
  words = {{a, b}};
  check(!fitWords(words, -80, 1, p, false), "No double contraction in one word");
  check(!fitWords(words, -40, 0, p, false), "Cannot overshoot without any spaces");
  check(fitWords(words, -40, 1, p, true)->gain == -62, "Recover slight overshoot with spacing");
  words.push_back({a});
  check(fitWords(words, -80, 1, p, false)->gain == -93, "Combine contractions in distinct words");
}

void testContraction() {
  struct Narrow : Shaper {
    bool reject = false;
    int width(std::u16string_view text, std::span<const Edit> edits) override {
      if (edits.empty()) return int(text.size()) * 200;
      check(edits.front().from == edits.front().to && edits.front().left < 0, "Keep the original glyph");
      return reject && text.size() == 5 ? -1 : int(text.size()) * 200 - 31;
    }
    std::vector<Base> inspect(std::u16string_view text) override {
      if (text.starts_with(u'a')) return {{"a.isol", 0}};
      return {};
    }
  } shaper;
  Policy p{123.2, 150, 4, 1.5, 2, .6, {{"bowl", {{"a.isol"}}, {}, {.25}, 1, {.8, 1.1, 1.8}, true}}};
  p.maxShrink = .04;
  p.maxExtraSpace = 300;
  const auto fit = Planner(shaper, p).plan(u"a b c", 970, 1300);
  check(fit.lines.size() == 1 && fit.lines[0].extraSpace == 1 && fit.lines[0].glyphCost > 0,
        "Narrow the wider candidate on an inline first row");
  shaper.reject = true;
  check(Planner(shaper, p).plan(u"a b c", 970, 1300).lines.size() == 2, "Reject failed positioning");
  const auto shortLine = Planner(shaper, p).plan(u"a b", 2500, 2500, true);
  check(shortLine.lines[0].fallback && shortLine.lines[0].extraSpace <= p.maxExtraSpace, "Cap excessive spacing");
  p.maxShrink = -1;
  rejects([&] { Planner invalid(shaper, p); });
}

struct ParagraphShaper : Shaper {
  int width(std::u16string_view text, std::span<const Edit> edits) override {
    int total = 0;
    for (auto c : text) {
      switch (c) {
        case u'a': total += 130; break;
        case u'b': case u'd': total += 160; break;
        case u'c': total += 90; break;
        case u'e': total += 140; break;
        case u' ': total += 50; break;
        default: total += 25;
      }
    }
    return total + 160 * int(edits.size());
  }
  std::vector<Base> inspect(std::u16string_view text) override {
    if (text.starts_with(u'a')) return {{"noon.isol", 0}};
    return {};
  }
};

// The three-word contexts differ from the complete line. Simulate GPOS
// changing the combined advance by five units or rejecting a combination.
struct ContextShaper : Shaper {
  int trials = 0;
  int width(std::u16string_view text, std::span<const Edit> edits) override {
    int advance = 100 * int(text.size());
    if (edits.empty()) return advance;
    if (text.size() == 7) {
      ++trials;
      if (edits.size() == 2) return -1;
      advance += 5;
    }
    return advance + 100 * int(edits.size());
  }
  std::vector<Base> inspect(std::u16string_view text) override {
    std::vector<Base> bases;
    for (unsigned i = 0; i < text.size(); ++i)
      if (text[i] == u'a') bases.push_back({"a.isol", i});
    return bases;
  }
};

void testPositioning() {
  ContextShaper shaper;
  Planner planner(shaper, {123.2, 50, 4, 0, 2, .6, {{"tail", {{"a.isol"}}, {}, {1}, 1, {.1, 0, 0}}}});
  const auto fit = [&](int capacity) {
    const auto p = planner.plan(u"a b c a", capacity, capacity, true);
    check(p.lines.size() == 1, "One complete line");
    return p.lines.front();
  };
  auto first = fit(810);
  check(first.extraSpace == 5 && first.changes.size() == 1 && first.changes[0].word == 0,
        "Measure final positioning and prefer the earliest tied action");
  const int trials = shaper.trials;
  check(fit(812).extraSpace == 7 && shaper.trials == trials, "Reuse positioned advance across widths");
  check(fit(800).extraSpace == 100, "Reject positioned overflow even for a cached measurement");
  auto failed = fit(905);
  check(failed.changes.empty() && failed.extraSpace == 205 && !failed.glyphCost && shaper.trials > trials,
        "Distinct combinations get their own validation and may fall back to spacing");
}

void testParagraph() {
  ParagraphShaper shaper;
  Policy p{123.2, 150, 4, 0, 2, .6, {{"alternate", {{"noon.isol"}}, {}, {0}, 1, {.1, 0, 0}}}};
  auto text = u"a b c d e";
  Planner cheap(shaper, p);
  p.rules.front().cost[0] = 10;
  Planner expensive(shaper, p);
  const auto a = cheap.plan(text, 500, 500, true), b = expensive.plan(text, 500, 500, true);
  check(a.lines.size() == 2 && a.lines[0].end == 3 && b.lines.size() == 2 && b.lines[0].end == 5,
        "Changing only glyph costs can change the global optimum");
  const auto plan = cheap.plan(u"a b c d e ۝٢", 310, 500, true);
  check(plan.lines.front().capacity == 310 && plan.lines.back().start <= 8, "Inline capacity and ayah number");
  for (size_t i = 1; i < plan.lines.size(); ++i) check(plan.lines[i].capacity == 500, "Continuation width");
  check(cheap.plan(text, 50, 500).startsOnNewLine, "Insufficient first measure");
  check(cheap.plan(u"  ", 500, 500).lines.empty(), "Empty paragraph");
  check(cheap.plan(u"a", 100, 100).lines[0].fallback, "Oversize indivisible word");
  rejects([&] { cheap.plan(text, 501, 500); });
}
} // namespace

int main() {
  testRules();
  testFit();
  testContraction();
  testParagraph();
  testPositioning();
}
