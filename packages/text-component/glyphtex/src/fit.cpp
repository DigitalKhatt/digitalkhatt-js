// SPDX-License-Identifier: MIT
#include "fit.h"
#include <algorithm>
#include <cmath>
#include <limits>
#include <stdexcept>
#include <unordered_map>

namespace glyphtex {
namespace {
constexpr double infinity = std::numeric_limits<double>::infinity();

std::string_view form(std::string_view name) {
  auto dot = name.find('.');
  if (dot == name.npos) return {};
  name.remove_prefix(dot + 1);
  return name.substr(0, name.find('.'));
}

bool joined(const Base& a, const Base& b) {
  const auto first = form(a.name), second = form(b.name);
  return (first == "init" || first == "medi") && (second == "medi" || second == "fina");
}

bool extended(const Base& base) {
  const auto& name = base.name;
  return base.left > 0 || base.right > 0 || name.ends_with(".expa") ||
         name.find(".expa.") != name.npos || name.starts_with("expa.") || name == "expa";
}

bool contains(const std::vector<std::string>& names, const std::string& name) {
  return std::find(names.begin(), names.end(), name) != names.end();
}
} // namespace

void validate(const Policy& p) {
  // Nonnegative costs make both the spacing upper bound and the paragraph
  // search's stretch lower bound safe.
  auto valid = [](double x) { return std::isfinite(x) && x >= 0; };
  if (!valid(p.nuqta) || !p.nuqta || !valid(p.spaceAllowance) || !p.spaceAllowance ||
      !valid(p.maxExtraSpace) || !valid(p.maxShrink) || p.maxShrink > 1 ||
      !valid(p.spaceWeight) || !valid(p.stretchWeight) || !valid(p.sameSubword) || !valid(p.otherSubword))
    throw std::invalid_argument("Invalid glyph policy units or weights");
  for (const auto& rule : p.rules) {
    if (rule.id.empty() || rule.match.empty() || rule.match.size() > 2 ||
        rule.steps.empty() || !valid(rule.ratio) ||
        !std::all_of(rule.steps.begin(), rule.steps.end(), valid) ||
        !std::all_of(rule.cost.begin(), rule.cost.end(), valid))
      throw std::invalid_argument("Invalid glyph rule: " + rule.id);
    for (const auto& names : rule.match)
      if (names.empty() || contains(names, ""))
        throw std::invalid_argument("Missing glyph name in rule: " + rule.id);
    for (const auto& [from, to] : rule.replace)
      if (!contains(rule.match.front(), from) || to.empty())
        throw std::invalid_argument("Invalid replacement in rule: " + rule.id);
  }
}

Choices opportunities(const Policy& policy, std::span<const Base> bases, Shaper& shaper,
                      std::u16string_view window, int natural, bool shrink) {
  Choices result;
  std::vector<unsigned> group(bases.size());
  for (size_t i = 1; i < bases.size(); ++i)
    group[i] = group[i-1] + !joined(bases[i-1], bases[i]);

  for (size_t i = 0; i < bases.size(); ++i) {
    const auto& first = bases[i];
    for (const auto& rule : policy.rules) {
      if (rule.shrink != shrink || !contains(rule.match[0], first.name)) continue;
      const bool join = rule.match.size() == 2;
      if (join && (i + 1 == bases.size() || group[i] != group[i+1] ||
                   !contains(rule.match[1], bases[i+1].name))) continue;

      auto replacement = rule.replace.find(first.name);
      const auto to = replacement != rule.replace.end() ? replacement->second :
                      join || shrink ? first.name : first.name + ".expa";
      double context = 0;
      for (size_t j = 0; j < bases.size(); ++j)
        if (extended(bases[j])) context += group[j] == group[i] ? policy.sameSubword : policy.otherSubword;

      for (double step : rule.steps) {
        if (shrink) step = -step;
        std::vector<Edit> edits{{first.cluster, first.name, to, step, 0}};
        if (join) {
          const auto& second = bases[i+1];
          edits.push_back({second.cluster, second.name, second.name, 0, step * rule.ratio});
        }
        const int measured = shaper.width(window, edits);
        if (measured < 0 || (shrink ? measured >= natural : measured <= natural)) continue;
        const int gain = measured - natural;
        const double length = std::abs(gain) / policy.nuqta;
        const auto [opening, linear, quadratic] = rule.cost;
        const double cost = opening + linear * length + quadratic * (length * length) + context;
        result.push_back({rule.id, 0, group[i], step, length, cost, context, gain, std::move(edits)});
      }
      break; // First match owns this site, even if its steps are unavailable.
    }
  }
  return result;
}

double spacingCost(int remaining, int spaces, const Policy& p) {
  if (remaining < 0 || remaining > spaces * p.maxExtraSpace) return infinity;
  if (!spaces) return remaining ? infinity : 0;
  return p.spaceWeight * spaces * std::pow(remaining / (spaces * p.spaceAllowance), 3);
}

std::optional<Fit> fitWords(std::span<const Choices> words, int gap, int spaces,
                            const Policy& p, bool spacesFirst) {
  const double reserve = spacesFirst ? spaces * std::min(p.spaceAllowance, p.maxExtraSpace) : 0;
  const double budget = std::max(0., gap - reserve);
  // Keep states in insertion order so ties consistently favor the first
  // solution. Immutable backpointers survive replacement of a cheaper state.
  struct State { int gain; double cost; size_t path; };
  struct Step { const Choice* choice; size_t previous; };
  std::vector<Step> paths{{nullptr, 0}};
  std::vector<State> states{{0, 0, 0}};
  std::unordered_map<int, size_t> index{{0, 0}};
  double upper = spacingCost(gap, spaces, p);
  for (const auto& choices : words) {
    if (choices.empty()) continue;
    // Only read the previous word's frontier, including when several
    // different joining runs of the current word offer actions.
    const auto previous = states;
    for (const auto& before : previous) {
      if (gap < 0 && before.gain <= gap) continue;
      for (const auto& choice : choices) {
        if ((choice.gain < 0) != (gap < 0)) continue;
        const double cost = before.cost + choice.cost;
        if (choice.gain > budget - before.gain || cost >= upper) continue;
        const int gain = before.gain + choice.gain;
        auto [it, inserted] = index.try_emplace(gain, states.size());
        if (inserted) states.push_back({gain, infinity, 0});
        auto& next = states[it->second];
        if (cost >= next.cost) continue;
        next = {gain, cost, paths.size()};
        paths.push_back({&choice, before.path});
        upper = std::min(upper, cost + spacingCost(gap - gain, spaces, p));
      }
    }
  }
  std::optional<Fit> best;
  size_t path = 0;
  double score = infinity;
  for (const auto& state : states) {
    const double spaceCost = spacingCost(gap - state.gain, spaces, p);
    if (state.cost + spaceCost < score) {
      score = state.cost + spaceCost;
      best = Fit{{}, state.gain, state.cost, spaceCost};
      path = state.path;
    }
  }
  if (!best) return {};
  for (; path; path = paths[path].previous) best->changes.push_back(*paths[path].choice);
  std::reverse(best->changes.begin(), best->changes.end());
  return best;
}
} // namespace glyphtex
