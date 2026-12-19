// SPDX-License-Identifier: MIT
#pragma once
#include <emscripten/val.h>
#include <glyphtex/planner.h>
#include <stdexcept>

namespace bindings {
using emscripten::val;

inline unsigned count(const val& array) {
  if (!val::global("Array").call<bool>("isArray", array))
    throw std::invalid_argument("Expected an array in glyph policy");
  return array["length"].as<unsigned>();
}

inline double number(const val& value) {
  if (value.typeOf().as<std::string>() != "number")
    throw std::invalid_argument("Expected a number in glyph policy");
  return value.as<double>();
}

inline glyphtex::Policy policyFrom(const val& data) {
  glyphtex::Policy p;
  p.nuqta = number(data["nuqta"]);
  p.spaceAllowance = number(data["spaceAllowance"]);
  p.spaceWeight = number(data["spaceWeight"]);
  p.stretchWeight = number(data["stretchWeight"]);
  if (!data["maxExtraSpace"].isUndefined()) p.maxExtraSpace = number(data["maxExtraSpace"]);
  if (!data["maxShrink"].isUndefined()) p.maxShrink = number(data["maxShrink"]);
  p.sameSubword = number(data["existing"]["sameSubword"]);
  p.otherSubword = number(data["existing"]["otherSubword"]);
  auto rules = data["rules"];
  for (unsigned i = 0, n = count(rules); i < n; ++i) {
    const auto item = rules[i];
    auto& rule = p.rules.emplace_back();
    rule.id = item["id"].as<std::string>();
    rule.shrink = item["shrink"].isTrue();
    auto match = item["match"];
    for (unsigned j = 0, m = count(match); j < m; ++j) {
      auto& slot = rule.match.emplace_back();
      const auto names = match[j];
      for (unsigned k = 0, l = count(names); k < l; ++k) slot.push_back(names[k].as<std::string>());
    }
    auto replace = item["replace"];
    if (!replace.isUndefined()) {
      auto keys = val::global("Object").call<val>("keys", replace);
      for (unsigned j = 0, m = count(keys); j < m; ++j) {
        const auto key = keys[j].as<std::string>();
        rule.replace.emplace(key, replace[key].as<std::string>());
      }
    }
    auto steps = item["steps"];
    for (unsigned j = 0, m = count(steps); j < m; ++j) rule.steps.push_back(number(steps[j]));
    if (!item["ratio"].isUndefined()) rule.ratio = number(item["ratio"]);
    auto cost = item["cost"];
    if (count(cost) != rule.cost.size()) throw std::invalid_argument("Expected three glyph cost coefficients");
    for (unsigned j = 0; j < rule.cost.size(); ++j) rule.cost[j] = number(cost[j]);
  }
  return p;
}

inline val toJS(const glyphtex::Paragraph& plan, const std::u16string& text) {
  auto result = val::object(), lines = val::array();
  result.set("startsOnNewLine", plan.startsOnNewLine);
  result.set("cost", plan.cost);
  for (const auto& line : plan.lines) {
    auto item = val::object(), changes = val::array(), edits = val::array();
    item.set("start", unsigned(line.start));
    item.set("end", unsigned(line.end));
    item.set("text", text.substr(line.start, line.end - line.start));
    item.set("capacity", line.capacity);
    item.set("naturalWidth", line.naturalWidth);
    item.set("width", line.width);
    item.set("applied", unsigned(line.changes.size()));
    item.set("extraSpace", line.extraSpace);
    item.set("glyphCost", line.glyphCost);
    item.set("spaceCost", line.spaceCost);
    item.set("stretchCost", line.stretchCost);
    item.set("fallback", line.fallback);
    item.set("cost", line.cost());
    for (const auto& choice : line.changes) {
      auto change = val::object(), endpoints = val::array();
      change.set("rule", choice.rule);
      change.set("kind", std::string(choice.gain < 0 ? "shrink" : choice.edits.size() == 2 ? "kashida" : "alternate"));
      change.set("subword", choice.subword);
      change.set("word", choice.word);
      change.set("step", choice.step);
      change.set("gain", choice.gain);
      change.set("length", choice.length);
      change.set("cost", choice.cost);
      change.set("contextCost", choice.contextCost);
      for (const auto& edit : choice.edits) {
        auto e = val::object();
        e.set("cluster", edit.cluster);
        e.set("from", edit.from);
        e.set("to", edit.to);
        e.set("left", edit.left);
        e.set("right", edit.right);
        endpoints.call<void>("push", e);
        edits.call<void>("push", e);
      }
      change.set("edits", endpoints);
      changes.call<void>("push", change);
    }
    item.set("changes", changes);
    item.set("edits", edits);
    lines.call<void>("push", item);
  }
  result.set("lines", lines);
  return result;
}
} // namespace bindings
