// SPDX-License-Identifier: MIT
#include "fit.h"
#include <algorithm>
#include <cmath>
#include <deque>
#include <limits>
#include <stdexcept>

namespace glyphtex {
namespace {
struct Range { size_t start, end; };

// Only U+0020 permits a break. Preserve CGJs, combining marks and offsets.
std::vector<Range> split(std::u16string_view text, bool groupMarkers) {
  std::vector<Range> ranges;
  for (size_t start = 0; (start = text.find_first_not_of(u' ', start)) != text.npos;) {
    const auto end = std::min(text.size(), text.find(u' ', start));
    if (groupMarkers && !ranges.empty() &&
        (text[start] == u'۝' || text[start] == u'۩' ||
         text[ranges.back().end - 1] == u'۞' || text[ranges.back().end - 1] == u'۝'))
      ranges.back().end = end;
    else
      ranges.push_back({start, end});
    start = end;
  }
  return ranges;
}

// Bounded FIFO with owned keys, supporting lookups by string view.
template<class Key, class Value, size_t limit>
class Cache {
  std::map<Key, Value, std::less<>> entries;
  std::deque<typename decltype(entries)::iterator> order;
public:
  const Value& get(const auto& key, auto create) {
    const auto hit = entries.find(key);
    if (hit != entries.end()) return hit->second;
    auto item = entries.emplace(Key(key), create()).first;
    order.push_back(item);
    if (order.size() > limit) {
      entries.erase(order.front());
      order.pop_front();
    }
    return item->second;
  }
};
} // namespace

struct Planner::Impl {
  Shaper& shaper;
  Policy policy;
  Cache<std::u16string, int, 2048> widths;
  using Trial = std::pair<std::u16string, std::vector<Edit>>;
  Cache<Trial, int, 512> positioned;
  using Window = std::pair<std::u16string, std::vector<Base>>;
  Cache<std::pair<bool, Window>, Choices, 1024> wordChoices;
  Cache<std::pair<bool, std::u16string>, std::vector<Choices>, 128> candidates;

  Impl(Shaper& s, Policy p) : shaper(s), policy(std::move(p)) {
    validate(policy);
    if (std::none_of(policy.rules.begin(), policy.rules.end(), [](const auto& rule) { return rule.shrink; }))
      policy.maxShrink = 0;
  }

  double limit(int capacity) const { return capacity + std::floor(capacity * policy.maxShrink); }

  int natural(std::u16string_view text) {
    return widths.get(text, [&] {
      const int width = shaper.width(text, {});
      if (width < 0) throw std::runtime_error("Cannot measure unedited text");
      return width;
    });
  }

  std::vector<Choices> inspect(std::u16string_view text, bool shrink) {
    // Resolve contextual names on this exact line, then measure trials with
    // the adjacent words for cross-word substitutions and positioning.
    const auto bases = shaper.inspect(text);
    const auto words = split(text, false);
    std::vector<Choices> result(words.size());
    size_t slot = 0;
    for (size_t i = 0; i < words.size(); ++i) {
      const auto origin = words[i ? i-1 : i].start;
      const auto end = words[i+1 < words.size() ? i+1 : i].end;
      Window window{std::u16string(text.substr(origin, end - origin)), {}};
      while (slot < bases.size() && bases[slot].cluster < words[i].end) {
        const auto& base = bases[slot++];
        if (base.cluster < words[i].start) continue;
        window.second.push_back(base);
        window.second.back().cluster -= origin;
      }
      result[i] = wordChoices.get(std::pair{shrink, window}, [&] {
        return opportunities(policy, window.second, shaper, window.first, natural(window.first), shrink);
      });
      for (auto& choice : result[i]) {
        choice.word = i;
        for (auto& edit : choice.edits) edit.cluster += origin;
      }
    }
    return result;
  }

  bool fit(Line& line, std::u16string_view text, bool spacesFirst) {
    const int gap = line.capacity - line.naturalWidth;
    const int spaces = std::count(text.begin(), text.end(), u' ');
    const bool shrink = gap < 0;
    const double reserve = spacesFirst && !shrink
      ? std::min(policy.spaceAllowance, policy.maxExtraSpace) * spaces : 0;
    std::span<const Choices> words;
    if (shrink || gap > reserve)
      words = candidates.get(std::pair{shrink, std::u16string(text)}, [&] { return inspect(text, shrink); });
    auto result = fitWords(words, gap, spaces, policy, spacesFirst);
    if (!result) return false;

    // Recheck the selected actions together with full-line positioning.
    std::vector<Edit> edits;
    for (const auto& choice : result->changes)
      edits.insert(edits.end(), choice.edits.begin(), choice.edits.end());
    int actual = line.naturalWidth;
    if (!edits.empty()) {
      // Adjacent CSS widths often choose the same combination. Its positioned
      // advance is independent of the remaining space and target measure.
      const Trial trial{std::u16string(text), std::move(edits)};
      actual = positioned.get(trial, [&] { return shaper.width(text, trial.second); });
    }
    if (actual != line.naturalWidth + result->gain) {
      if (shrink && (actual < 0 || actual >= line.naturalWidth || actual > line.capacity)) return false;
      if (!shrink && (actual <= line.naturalWidth || actual > line.capacity - reserve)) {
        actual = line.naturalWidth;
        result->changes.clear();
        result->glyphCost = 0;
      }
      result->spaceCost = spacingCost(line.capacity - actual, spaces, policy);
      if (!std::isfinite(result->spaceCost)) return false;
    }
    line.width = line.capacity;
    line.extraSpace = line.capacity - actual;
    line.glyphCost = result->glyphCost;
    line.spaceCost = result->spaceCost;
    line.changes = std::move(result->changes);
    return true;
  }
};

Planner::Planner(Shaper& s, Policy p) : impl(std::make_unique<Impl>(s, std::move(p))) {}
Planner::~Planner() = default;

Paragraph Planner::plan(std::u16string_view text, int firstWidth, int lineWidth,
                        bool justifyLast, bool spacesFirst) {
  if (lineWidth <= 0 || firstWidth < 0 || firstWidth > lineWidth)
    throw std::invalid_argument("Invalid paragraph widths");
  const auto groups = split(text, true);
  const auto n = groups.size();
  Paragraph plan;
  if (!n) return plan;
  const auto& policy = impl->policy;
  if (firstWidth < lineWidth) {
    const auto first = text.substr(groups[0].start, groups[0].end - groups[0].start);
    Line probe;
    probe.capacity = firstWidth;
    probe.naturalWidth = impl->natural(first);
    plan.startsOnNewLine = probe.naturalWidth > impl->limit(firstWidth) ||
      (probe.naturalWidth > firstWidth && !impl->fit(probe, first, spacesFirst));
  }

  // Knuth–Plass with additive costs. Only the initial line can have a
  // different measure, so one best continuation per legal break suffices.
  struct Suffix {
    size_t next = 0, fallbacks = std::numeric_limits<size_t>::max();
    double cost = 0;
    Line line;
    bool improves(size_t count, double score) const {
      return count < fallbacks || (count == fallbacks && score < cost);
    }
  };
  std::vector<Suffix> best(n + 1);
  best[n].fallbacks = 0;
  for (size_t i = n; i-- > 0;) {
    const int capacity = i == 0 && !plan.startsOnNewLine ? firstWidth : lineWidth;
    const auto maximum = impl->limit(capacity);
    const size_t start = groups[i].start;
    std::vector<int> widths;
    for (size_t j = i; j < n; ++j) {
      const int width = impl->natural(text.substr(start, groups[j].end - start));
      if (width > maximum && j > i) break;
      widths.push_back(width);
      if (width > maximum) break;
    }
    // Fullest candidates first. Skip fitting when the stretch penalty
    // alone rules out an improvement over the current continuation.
    auto& current = best[i];
    for (size_t k = widths.size(); k-- > 0;) {
      const size_t next = i + k + 1;
      const auto& tail = best[next];
      const int gap = capacity - widths[k];
      const bool justify = gap < 0 ? widths[k] <= maximum : gap > 0 && (next != n || justifyLast);
      const double stretch = gap / policy.nuqta;
      const double bound = justify ? policy.stretchWeight * (stretch * stretch) / (capacity / 1000.) : 0;
      if (!current.improves(tail.fallbacks, bound + tail.cost)) continue;
      Line line;
      line.start = start;
      line.end = groups[i+k].end;
      line.capacity = capacity;
      line.width = line.naturalWidth = widths[k];
      line.stretchCost = bound;
      line.fallback = widths[k] > maximum || (justify && !impl->fit(line, text.substr(start, line.end - start), spacesFirst));
      if (k && gap < 0 && line.fallback) continue;
      const size_t count = tail.fallbacks + line.fallback;
      const double cost = line.cost() + tail.cost;
      if (current.improves(count, cost)) current = {next, count, cost, std::move(line)};
      if (current.fallbacks == 0 && current.cost == 0) break;
    }
  }
  plan.cost = best[0].cost;
  for (size_t i = 0; i < n; i = best[i].next) plan.lines.push_back(std::move(best[i].line));
  return plan;
}
} // namespace glyphtex
