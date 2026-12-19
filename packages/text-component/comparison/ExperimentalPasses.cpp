// Frozen character-based passes from the dk-text prototype. Only the
// A/B comparison builds these. They use the engine's unchanged width trials.
// SPDX-License-Identifier: MIT
#include "ExperimentalLine.h"
#include "JustificationShaping.h"
#include <digitalkhatt/core/Regex16.h>
#include <algorithm>
#include <cmath>
#include <set>

namespace digitalkhatt::justify {
namespace {
using namespace runtime;
using std::map;
using std::max;
using std::min;
using std::set;
using std::vector;

constexpr double nuqta = 123.2;
constexpr double passIncrement = 0.25;

struct Trial : JustInfo {
  int pass = 0;
  double firstPassRate = 0;
  ExperimentalFit fit;

  void record(double before, int first, int second) {
    const double delta = textLineWidth - before;
    fit.glyphCost += (firstPassRate + passIncrement * (pass - 1)) * std::abs(delta) / nuqta;
    ++fit.applied;
    fit.stretchSites.push_back(first);
    if (second >= 0) fit.stretchSites.push_back(second);
  }
};

// Drops every occurrence of the literal substring, mirroring QString::replace(substr, "").
TextString removeSubstring(TextView text, TextView substr) {
  TextString result{text};
  size_t pos = result.find(substr);
  while (pos != TextString::npos) {
    result.erase(pos, substr.size());
    pos = result.find(substr, pos);
  }
  return result;
}

// Mirrors QString::arg(...): each call substitutes every occurrence of the
// next %N marker (so a repeated marker like "%1 ... %1" gets the same value
// everywhere), letting the kashida/alternate patterns below be assembled from
// the same named character-class variables the original Qt code used.
TextString formatPattern(TextView tmpl, TextView a1) {
  return replaceAll(TextString(tmpl), u"%1", a1);
}
TextString formatPattern(TextView tmpl, TextView a1, TextView a2) {
  return replaceAll(formatPattern(tmpl, a1), u"%2", a2);
}
TextString formatPattern(TextView tmpl, TextView a1, TextView a2, TextView a3) {
  return replaceAll(formatPattern(tmpl, a1, a2), u"%3", a3);
}

struct SubWordsMatch {
  vector<int> subWordIndexes;
  vector<vector<Regex16Match>> matches;
};

static SubWordsMatch matchSubWords(const WordInfo& wordInfo, const vector<Regex16>& regExprs) {
  SubWordsMatch result;

  for (int subIndex = 0; subIndex < static_cast<int>(wordInfo.subwords.size()); subIndex++) {
    const auto& subWord = wordInfo.subwords[subIndex];

    result.matches.push_back({});

    auto& subWordMatches = result.matches.back();

    for (const auto& regExpr : regExprs) {
      int offset = 0;
      while (offset <= static_cast<int>(subWord.baseText.size())) {
        auto match = regExpr.match(subWord.baseText, offset);
        if (!match.hasMatch()) break;
        subWordMatches.push_back(match);
        const int nextOffset = match.end();
        offset = nextOffset > offset ? nextOffset : offset + 1;
      }
    }

    if (subWordMatches.size() > 0) {
      result.subWordIndexes.push_back(subIndex);
    }
  }

  return result;
}

struct Appliedfeature {
  TextFontFeatures feature;
  int (*calcNewValue)(int, int);
};

static vector<TextFontFeatures> mergeFeatures(const vector<TextFontFeatures>& prevFeatures, const vector<Appliedfeature>& newFeatures) {
  vector<TextFontFeatures> mergedFeatures{prevFeatures};

  if (newFeatures.size() > 0) {
    for (auto& newFeature : newFeatures) {
      auto exist = std::find_if(mergedFeatures.begin(), mergedFeatures.end(), [&newFeature](const TextFontFeatures& x) { return x.name == newFeature.feature.name; });

      if (exist != mergedFeatures.end()) {
        exist->value = newFeature.calcNewValue != nullptr ? newFeature.calcNewValue(exist->value, newFeature.feature.value) : newFeature.feature.value;
      } else {
        auto cloneNewFeature = TextFontFeatures{
            .name = newFeature.feature.name,
            .value = newFeature.calcNewValue != nullptr ? newFeature.calcNewValue(0, newFeature.feature.value) : newFeature.feature.value};
        mergedFeatures.push_back(cloneNewFeature);
      }
    }
  }

  return mergedFeatures;
}

static AppliedResult applyAlternate(const LineTextInfo& lineTextInfo, Trial& justInfo, int wordIndex, int indexInLine) {
  const auto& lineText = lineTextInfo.lineText;
  auto tempResult{justInfo.fontFeatures};

  vector<TextFontFeatures> prevFeatures;

  AppliedResult appliedResult = AppliedResult::Forbiden;

  auto prevFeaturesIter = tempResult.find(indexInLine);

  if (prevFeaturesIter != tempResult.end()) {
    prevFeatures = prevFeaturesIter->second;

    auto cv02 = std::find_if(prevFeatures.begin(), prevFeatures.end(), [](const TextFontFeatures& x) { return x.name == "cv02"; });

    if (cv02 != prevFeatures.end() && cv02->value > 0) {
      return appliedResult;
    }
  }

  auto newFeatures = mergeFeatures(prevFeatures, {Appliedfeature{.feature = {
                                                                     .name = "cv01", .value = 1},
                                                                 .calcNewValue = [](int prev, int curr) {
                                                                   return min(prev + curr, 12);
                                                                 }}});

  tempResult.insert_or_assign(indexInLine, newFeatures);

  int fathaIndex = -1;
  if (indexInLine + 1 < static_cast<int>(lineText.size()) && lineText[indexInLine + 1] == U'\u064E') {
    fathaIndex = indexInLine + 1;
  } else if (indexInLine + 2 < static_cast<int>(lineText.size()) && lineText[indexInLine + 1] == U'\u0651' && lineText[indexInLine + 2] == U'\u064E') {
    fathaIndex = indexInLine + 2;
  }

  if (fathaIndex != -1) {
    double cv01Value = 0;
    auto ff = std::find_if(newFeatures.begin(), newFeatures.end(), [](const TextFontFeatures& x) { return x.name == "cv01"; });
    if (ff != newFeatures.end()) {
      cv01Value = ff->value;
    }

    tempResult.insert_or_assign(fathaIndex, vector<TextFontFeatures>{TextFontFeatures{.name = "cv01", .value = 1.0 + floor(cv01Value / 3)}});
  }

  appliedResult = tryApplyFeatures(wordIndex, lineTextInfo, justInfo, tempResult);

  return appliedResult;
}

static bool applyAlternatesSubWords(const LineTextInfo& lineTextInfo, Trial& justInfo, TextString chars, int nbLevels) {
  const auto& wordInfos = lineTextInfo.wordInfos;

  vector<SubWordsMatch> matchresult;

  // Call sites only ever pass a handful of distinct `chars` values, so cache
  // the compiled regex per value instead of paying for a fresh PCRE2 compile
  // + JIT (Regex16's copy constructor recompiles too, so this must be looked
  // up by reference, never copied out of the cache).
  static map<TextString, vector<Regex16>> regExprAltCache;
  auto cached = regExprAltCache.find(chars);
  if (cached == regExprAltCache.end()) {
    cached = regExprAltCache.emplace(chars, vector<Regex16>{makeRegex16(formatPattern(u"^.*(?<alt>[%1])$", chars))}).first;
  }
  const vector<Regex16>& regExprAlt = cached->second;

  for (int wordIndex = 0; wordIndex < static_cast<int>(wordInfos.size()); wordIndex++) {
    matchresult.push_back(matchSubWords(wordInfos[wordIndex], regExprAlt));
  }

  for (int level = 1; level <= nbLevels; level++) {
    ++justInfo.pass;
    for (int wordIndex = 0; wordIndex < static_cast<int>(wordInfos.size()); wordIndex++) {
      const auto& wordInfo = wordInfos[wordIndex];
      const auto& subWordsMatch = matchresult[wordIndex];

      for (int i = subWordsMatch.subWordIndexes.size() - 1; i >= 0; i--) {
        auto subWordIndex = subWordsMatch.subWordIndexes[i];
        auto matchIndex = subWordsMatch.matches[subWordIndex][0].start("alt");
        auto indexInLine = wordInfo.startIndex + wordInfo.subwords[subWordIndex].baseIndexes[matchIndex];

        const double before = justInfo.textLineWidth;
        auto appliedResult = applyAlternate(lineTextInfo, justInfo, wordIndex, indexInLine);
        if (appliedResult == AppliedResult::Positive)
          justInfo.record(before, indexInLine, -1);

        if (appliedResult == AppliedResult::Overflow) {
          return true;
        } else if (appliedResult == AppliedResult::Forbiden) {
          continue;
        } else {
          break;
        }
      }
    }
  }
  return false;
}

static const TextString rightKashExp = TextString(u"بتثنيئ") + u"جحخ" + u"سش" + u"صض" + u"طظ" + u"عغ" + u"فق" + u"م" + u"ه";
static const TextString leftKash = TextString(u"ئبتثني") + u"جحخ" + u"طظ" + u"عغ" + u"فق" + u"ةلم" + u"رز";
static const TextString mediLeftAsendant = u"ل";
static const TextString finalAscendant = u"آادذٱأإكلهة";
static const TextString leftKashNoRaZay = removeSubstring(leftKash, u"رز");

static const auto regexBeh = vector<Regex16>{makeRegex16(u"^.+(?<k1>[بتثنيسشصض][بتثنيم]).+$")};
static const auto regexFinaAscendant = vector<Regex16>{
    makeRegex16(formatPattern(u"^.*(?<k1>[%1][%2])$", rightKashExp + u"ل", finalAscendant))};
static const auto regexOtherKashidas = vector<Regex16>{
    makeRegex16(formatPattern(u".*(?<k1>[%1][رز])", rightKashExp)),
    makeRegex16(formatPattern(u".*(?<k1>[%1](?:[%2]|[%3]))", rightKashExp, mediLeftAsendant, leftKashNoRaZay)),
};
static const auto regexKaf = vector<Regex16>{makeRegex16(u"^.*(?<k1>[ك].).*$")};
static const auto regexSecondKashidaNotSameSubWord = vector<Regex16>{
    makeRegex16(u"^.+(?<k1>[بتثنيسشصض][بتثنيم]).+$"),
    makeRegex16(formatPattern(u"^.*(?<k1>[%1][آادذٱأإكلهة])$", rightKashExp)),
    makeRegex16(formatPattern(u".*(?<k1>[%1][رز])", rightKashExp)),
    makeRegex16(formatPattern(u".*(?<k1>[%1](?:[%2]|[%3]))", rightKashExp, mediLeftAsendant, leftKashNoRaZay)),
};
static const auto regexSecondKashidaSameSubWord = vector<Regex16>{
    makeRegex16(u"^.+(?<k1>[بتثنيسشصض][بتثنيم]).+"),
    makeRegex16(formatPattern(u"(?<k1>[%1][آادذٱأإكلهة])$", rightKashExp)),
    makeRegex16(formatPattern(u"(?<k1>[%1][رز])", rightKashExp)),
    makeRegex16(formatPattern(u"(?<k1>[%1](?:[%2]|[%3]))", rightKashExp, mediLeftAsendant, leftKashNoRaZay)),
};

static void DealWithDecomposition(
    int firstMatchIndex,
    int secondMatchIndex,
    const WordInfo& wordInfo,
    const SubWordInfo& subWordInfo,
    const LineTextInfo& lineTextInfo,
    vector<TextFontFeatures>& secondNewFeatures,
    vector<Appliedfeature>& firstAppliedFeatures) {
  auto firstIndexInLine = wordInfo.startIndex + firstMatchIndex;
  auto secondIndexInLine = wordInfo.startIndex + secondMatchIndex;
  auto& lineText = lineTextInfo.lineText;

  auto chark3 = lineText[firstIndexInLine];
  auto chark4 = lineText[secondIndexInLine];

  if (
      contains(u"ه", chark3) &&
      contains(u"م", chark4) &&
      subWordInfo.baseIndexes.back() == secondMatchIndex) {
    firstAppliedFeatures.push_back({.feature = {.name = "cv11", .value = 1}});
    secondNewFeatures.push_back({.name = "cv11", .value = 1});
  } else if (
      contains(u"بتثنيئ", chark3) &&
      subWordInfo.baseIndexes[0] == firstMatchIndex &&
      contains(u"جحخ", chark4)) {
    firstAppliedFeatures.push_back({.feature = {.name = "cv12", .value = 1}});
    secondNewFeatures.push_back({.name = "cv12", .value = 1});
  } else if (
      contains(u"م", chark3) &&
      subWordInfo.baseIndexes[0] == firstMatchIndex &&
      contains(u"جحخ", chark4)) {
    firstAppliedFeatures.push_back({.feature = {.name = "cv13", .value = 1}});
    secondNewFeatures.push_back({.name = "cv13", .value = 1});
  } else if (
      contains(u"فق", chark3) &&
      subWordInfo.baseIndexes[0] == firstMatchIndex &&
      contains(u"جحخ", chark4)) {
    firstAppliedFeatures.push_back({.feature = {.name = "cv14", .value = 1}});
    secondNewFeatures.push_back({.name = "cv14", .value = 1});
  } else if (
      contains(u"ل", chark3) &&
      subWordInfo.baseIndexes[0] == firstMatchIndex &&
      contains(u"جحخ", chark4)) {
    firstAppliedFeatures.push_back({.feature = {.name = "cv15", .value = 1}});
    secondNewFeatures.push_back({.name = "cv15", .value = 1});
  } else if (
      contains(u"عغ", chark3) &&
      subWordInfo.baseIndexes[0] == firstMatchIndex &&
      (contains(u"آادذٱأإل", chark4) ||
       (contains(u"بتثنيئ", chark4) && subWordInfo.baseText.size() > 2 &&
        contains(u"سش", subWordInfo.baseText[2])))) {
    firstAppliedFeatures.push_back({.feature = {.name = "cv16", .value = 1}});
    secondNewFeatures.push_back({.name = "cv16", .value = 1});
  } else if (contains(u"جحخ", chark3)) {
    if (
        contains(u"آادذٱأإل", chark4) ||
        (contains(u"هة", chark4) &&
         subWordInfo.baseIndexes.back() == secondMatchIndex) ||
        (contains(u"بتثنيئ", chark4) &&
         subWordInfo.baseIndexes.size() > 1 &&
         subWordInfo.baseIndexes.end()[-2] == secondMatchIndex &&
         contains(u"رزن", subWordInfo.baseText.back()))) {
      firstAppliedFeatures.push_back({.feature = {.name = "cv16", .value = 1}});
      secondNewFeatures.push_back({.name = "cv16", .value = 1});
    } else if (subWordInfo.baseIndexes[0] == firstMatchIndex && contains(u"م", chark4)) {
      firstAppliedFeatures.push_back({.feature = {.name = "cv18", .value = 1}});
      secondNewFeatures.push_back({.name = "cv18", .value = 1});
    }
  } else if (contains(u"سشصض", chark3) && contains(u"رز", chark4)) {
    firstAppliedFeatures.push_back({.feature = {.name = "cv17", .value = 1}});
    secondNewFeatures.push_back({.name = "cv17", .value = 1});
  } else if (contains(u"ل", chark3) && subWordInfo.baseIndexes[0] == firstMatchIndex && contains(u"د", chark4)) {
    firstAppliedFeatures.push_back({.feature = {.name = "cv19", .value = 1}});
    secondNewFeatures.push_back({.name = "cv19", .value = 1});
  }
}

static AppliedResult applyKashida(
    const LineTextInfo& lineTextInfo,
    Trial& justInfo,
    int wordIndex,
    int subWordIndex,
    int firstSubWordMatchIndex,
    int secondSubWordMacthIndex) {
  auto& wordInfos = lineTextInfo.wordInfos;
  auto& lineText = lineTextInfo.lineText;
  auto& wordInfo = wordInfos[wordIndex];
  auto& subWordInfo = wordInfo.subwords[subWordIndex];
  auto firstMatchIndex = subWordInfo.baseIndexes[firstSubWordMatchIndex];
  auto secondMatchIndex = subWordInfo.baseIndexes[secondSubWordMacthIndex];
  auto firstIndexInLine = wordInfo.startIndex + firstMatchIndex;
  auto secondIndexInLine = wordInfo.startIndex + secondMatchIndex;

  auto chark3 = lineText[firstIndexInLine];
  auto chark4 = lineText[secondIndexInLine];

  map<int, vector<TextFontFeatures>> tempResult{justInfo.fontFeatures};

  auto firstPrevFeatures = tempResult[firstIndexInLine];
  auto secondPrevFeatures = tempResult[secondIndexInLine];

  AppliedResult appliedResult = AppliedResult::Forbiden;

  auto ff = std::find_if(secondPrevFeatures.begin(), secondPrevFeatures.end(), [](const TextFontFeatures& x) { return x.name == "cv01"; });
  if (ff != secondPrevFeatures.end()) return appliedResult;

  if (
      chark4 == U'ق' &&
      subWordInfo.baseIndexes.back() == secondMatchIndex) {
    return appliedResult;
  } else if (
      chark3 == U'ل' &&
      (chark4 == U'ك' ||
       // chark4 == U'د' ||
       // chark4 == U'ذ' ||
       chark4 == U'ة' ||
       (chark4 == U'ه' &&
        subWordInfo.baseIndexes.back() == secondMatchIndex))) {
    return appliedResult;
  } else if (
      contains(u"ئبتثنيى", chark3) &&
      subWordInfo.baseIndexes[0] != firstMatchIndex &&
      contains(u"رز", chark4)) {
    return appliedResult;
  }

  vector<TextFontFeatures> secondNewFeatures;

  vector<Appliedfeature> firstAppliedFeatures{Appliedfeature{.feature = {.name = "cv01", .value = 1}, .calcNewValue = [](int prev, int curr) { return min(prev + curr, 6); }}};

  if (contains(u"بتثنيئ", chark3)) {
    firstAppliedFeatures.push_back({.feature = {.name = "cv10", .value = 1}});
  }

  // decomposition

  DealWithDecomposition(firstMatchIndex, secondMatchIndex, wordInfo, subWordInfo, lineTextInfo, secondNewFeatures, firstAppliedFeatures);

  auto firstNewFeatures = mergeFeatures(
      firstPrevFeatures,
      firstAppliedFeatures);

  int cv01Value = 0;

  ff = std::find_if(firstNewFeatures.begin(), firstNewFeatures.end(), [](const TextFontFeatures& x) { return x.name == "cv01"; });
  if (ff != firstNewFeatures.end()) {
    cv01Value = ff->value;
  }

  int cv02Value;

  if (contains(finalAscendant, chark4) && subWordInfo.baseIndexes.back() == secondMatchIndex) {
    cv02Value = cv01Value;
  } else {
    cv02Value = 2 * cv01Value;
  }

  secondNewFeatures.push_back({.name = "cv02", .value = double(cv02Value)});

  tempResult.insert_or_assign(firstIndexInLine, firstNewFeatures);
  tempResult.insert_or_assign(secondIndexInLine, secondNewFeatures);

  appliedResult = tryApplyFeatures(wordIndex, lineTextInfo, justInfo, tempResult);

  return appliedResult;
}

static AppliedResult applyKaf(
    const LineTextInfo& lineTextInfo,
    Trial& justInfo,
    int wordIndex,
    int subWordIndex,
    int firstSubWordMatchIndex,
    int secondSubWordMacthIndex) {
  auto& wordInfos = lineTextInfo.wordInfos;
  auto& lineText = lineTextInfo.lineText;
  auto& wordInfo = wordInfos[wordIndex];
  auto& subWordInfo = wordInfo.subwords[subWordIndex];
  auto firstMatchIndex = subWordInfo.baseIndexes[firstSubWordMatchIndex];
  auto secondMatchIndex = subWordInfo.baseIndexes[secondSubWordMacthIndex];

  auto firstIndexInLine = wordInfo.startIndex + firstMatchIndex;
  auto secondIndexInLine = wordInfo.startIndex + secondMatchIndex;

  auto chark4 = lineText[secondIndexInLine];

  map<int, vector<TextFontFeatures>> tempResult{justInfo.fontFeatures};

  auto firstPrevFeatures = tempResult[firstIndexInLine];
  auto secondPrevFeatures = tempResult[secondIndexInLine];

  if (chark4 == U'ن') {
    for (const auto& feature : secondPrevFeatures) {
      if (feature.name == "cv01" && feature.value > 0) {
        return AppliedResult::Forbiden;
      }
    }
  }

  vector<Appliedfeature> firstAppliedFeatures{{.feature = {.name = "cv03", .value = 1}, .calcNewValue = [](int prev, int curr) { return 1; }}};

  tempResult.insert_or_assign(firstIndexInLine, mergeFeatures(firstPrevFeatures, firstAppliedFeatures));

  vector<Appliedfeature> secondAppliedFeatures{{.feature = {.name = "cv03", .value = 1}, .calcNewValue = [](int prev, int curr) { return 1; }}};

  auto firstNewFeatures = mergeFeatures(secondPrevFeatures, secondAppliedFeatures);

  tempResult.insert_or_assign(secondIndexInLine, firstNewFeatures);

  int fathaIndex = -1;

  if (firstIndexInLine + 1 < static_cast<int>(lineText.size()) &&
      lineText[firstIndexInLine + 1] == U'\u064E') {
    fathaIndex = firstIndexInLine + 1;
  } else if (
      firstIndexInLine + 2 < static_cast<int>(lineText.size()) &&
      lineText[firstIndexInLine + 1] == U'\u0651' &&
      lineText[firstIndexInLine + 2] == U'\u064E') {
    fathaIndex = firstIndexInLine + 2;
  }

  if (fathaIndex != -1) {
    int cv01Value = 0;
    auto ff = std::find_if(firstNewFeatures.begin(), firstNewFeatures.end(), [](const TextFontFeatures& x) { return x.name == "cv01"; });

    if (ff != firstNewFeatures.end()) {
      cv01Value = ff->value;
    }
    tempResult.insert_or_assign(fathaIndex, vector<TextFontFeatures>{{.name = "cv01", .value = 1.0 + floor(cv01Value / 3)}});
  }

  auto appliedResult = tryApplyFeatures(
      wordIndex,
      lineTextInfo,
      justInfo,
      tempResult);

  return appliedResult;
}

static bool applyKashidasSubWords(
    const LineTextInfo& lineTextInfo,
    Trial& justInfo,
    StretchType type,
    int nbLevels) {
  auto& wordInfos = lineTextInfo.wordInfos;
  vector<SubWordsMatch> matchresult;

  vector<Regex16> regExprs;
  switch (type) {
    case StretchType::Beh:
      regExprs = regexBeh;
      break;
    case StretchType::FinaAscendant:
      regExprs = regexFinaAscendant;
      break;
    case StretchType::OtherKashidas:
      regExprs = regexOtherKashidas;
      break;
    case StretchType::Kaf:
      regExprs = regexKaf;
      break;
    case StretchType::SecondKashidaNotSameSubWord:
      regExprs = regexSecondKashidaNotSameSubWord;
      break;
    case StretchType::SecondKashidaSameSubWord:
      regExprs = regexSecondKashidaSameSubWord;
      break;
    case StretchType::BehNonGreedy:
    case StretchType::None:
      return false;
  }

  for (int wordIndex = 0; wordIndex < static_cast<int>(wordInfos.size()); wordIndex++) {
    matchresult.push_back(matchSubWords(wordInfos[wordIndex], regExprs));
  }

  for (int level = 1; level <= nbLevels; level++) {
    ++justInfo.pass;
    for (int wordIndex = 0; wordIndex < static_cast<int>(wordInfos.size()); wordIndex++) {
      auto& subWordsMatch = matchresult[wordIndex];
      auto& wordLayout = justInfo.layoutResult[wordIndex];

      auto type1Applied = wordLayout.appliedKashidas.find(StretchType::Beh);
      auto type2Applied = wordLayout.appliedKashidas.find(StretchType::FinaAscendant);
      auto type3Applied = wordLayout.appliedKashidas.find(StretchType::OtherKashidas);
      auto type5Applied = wordLayout.appliedKashidas.find(StretchType::SecondKashidaNotSameSubWord);

      if (type == StretchType::Beh && (type2Applied != wordLayout.appliedKashidas.end() || type3Applied != wordLayout.appliedKashidas.end())) continue;
      if (type == StretchType::FinaAscendant && (type1Applied != wordLayout.appliedKashidas.end() || type3Applied != wordLayout.appliedKashidas.end()))
        continue;
      if (type == StretchType::OtherKashidas && (type1Applied != wordLayout.appliedKashidas.end() || type2Applied != wordLayout.appliedKashidas.end()))
        continue;

      auto done = false;

      for (
          int i = subWordsMatch.subWordIndexes.size() - 1;
          i >= 0 && !done;
          i--) {
        auto subWordIndex = subWordsMatch.subWordIndexes[i];

        for (auto match : subWordsMatch.matches[subWordIndex]) {
          auto firstSubWordMatchIndex = match.start("k1");

          if (firstSubWordMatchIndex == -1) continue;
          auto secondSubWordMacthIndex = firstSubWordMatchIndex + 1;

          if (type == StretchType::SecondKashidaNotSameSubWord) {
            auto type123 = type1Applied != wordLayout.appliedKashidas.end()   ? type1Applied
                           : type2Applied != wordLayout.appliedKashidas.end() ? type2Applied
                           : type3Applied != wordLayout.appliedKashidas.end() ? type3Applied
                                                                              : wordLayout.appliedKashidas.end();
            if (type123 != wordLayout.appliedKashidas.end() && type123->second.subWordIndex == subWordIndex) continue;
          } else if (type == StretchType::SecondKashidaSameSubWord) {
            auto type123 = type1Applied != wordLayout.appliedKashidas.end()   ? type1Applied
                           : type2Applied != wordLayout.appliedKashidas.end() ? type2Applied
                           : type3Applied != wordLayout.appliedKashidas.end() ? type3Applied
                                                                              : wordLayout.appliedKashidas.end();

            if (
                type123 != wordLayout.appliedKashidas.end() &&
                type123->second.subWordIndex == subWordIndex &&
                type123->second.characterIndexInSubWord == firstSubWordMatchIndex)
              continue;
            if (
                type5Applied != wordLayout.appliedKashidas.end() &&
                type5Applied->second.subWordIndex == subWordIndex &&
                type5Applied->second.characterIndexInSubWord == firstSubWordMatchIndex)
              continue;
          }

          AppliedResult appliedResult = AppliedResult::Forbiden;

          const double before = justInfo.textLineWidth;
          if (type == StretchType::Kaf) {
            appliedResult = applyKaf(lineTextInfo, justInfo, wordIndex, subWordIndex, firstSubWordMatchIndex, secondSubWordMacthIndex);
          } else {
            appliedResult = applyKashida(lineTextInfo, justInfo, wordIndex, subWordIndex, firstSubWordMatchIndex, secondSubWordMacthIndex);
          }

          if (appliedResult == AppliedResult::Positive) {
            const auto& word = wordInfos[wordIndex];
            const auto& offsets = word.subwords[subWordIndex].baseIndexes;
            justInfo.record(before, word.startIndex + offsets[firstSubWordMatchIndex],
                            word.startIndex + offsets[secondSubWordMacthIndex]);
            wordLayout.appliedKashidas.insert_or_assign(type, SubWordCharIndex{subWordIndex, firstSubWordMatchIndex});
          } else if (appliedResult == AppliedResult::Overflow) {
            return true;
          } else if (appliedResult == AppliedResult::Forbiden) {
            continue;
          }

          done = true;

          break;
        }
      }
    }
  }
  return false;
}

static void applyExperimentalJust(const LineTextInfo& lineTextInfo, Trial& justInfo) {
  applyKashidasSubWords(lineTextInfo, justInfo, StretchType::Beh, 2) ||
      applyAlternatesSubWords(lineTextInfo, justInfo, u"بتثكن", 2) ||
      applyKashidasSubWords(lineTextInfo, justInfo, StretchType::FinaAscendant, 3) ||
      applyKashidasSubWords(lineTextInfo, justInfo, StretchType::OtherKashidas, 2) ||
      applyAlternatesSubWords(lineTextInfo, justInfo, u"ىصضسشفقيئ", 2) ||
      applyKashidasSubWords(lineTextInfo, justInfo, StretchType::Kaf, 1) ||
      applyKashidasSubWords(lineTextInfo, justInfo, StretchType::Beh, 1) ||
      applyAlternatesSubWords(lineTextInfo, justInfo, u"بتثكن", 1) ||
      applyKashidasSubWords(lineTextInfo, justInfo, StretchType::FinaAscendant, 1) ||
      applyKashidasSubWords(lineTextInfo, justInfo, StretchType::OtherKashidas, 1) ||
      applyAlternatesSubWords(lineTextInfo, justInfo, u"ىصضسشفقيئ", 1) ||
      applyAlternatesSubWords(lineTextInfo, justInfo, u"بتثكن", 2) ||
      applyAlternatesSubWords(lineTextInfo, justInfo, u"ىصضسشفقيئبتثكن", 2) ||
      applyKashidasSubWords(lineTextInfo, justInfo, StretchType::Beh, 1) ||
      applyKashidasSubWords(lineTextInfo, justInfo, StretchType::FinaAscendant, 1) ||
      applyKashidasSubWords(lineTextInfo, justInfo, StretchType::OtherKashidas, 1) ||
      applyAlternatesSubWords(lineTextInfo, justInfo, u"ىصضسشفقيئبتثكن", 2) ||
      applyKashidasSubWords(lineTextInfo, justInfo, StretchType::SecondKashidaNotSameSubWord, 2) ||
      applyKashidasSubWords(lineTextInfo, justInfo, StretchType::SecondKashidaSameSubWord, 2);
}
static std::vector<runtime::StretchWindow> stretchWindows(const std::vector<WordInfo>& words) {
  // The adjacent glyph can itself be a contextual alternate, e.g. feh before yeh.
  constexpr std::size_t neighborBases = 2;
  std::vector<runtime::StretchWindow> windows;
  windows.reserve(words.size());
  for (std::size_t i = 0; i < words.size(); ++i) {
    int start = words[i].startIndex;
    int end = words[i].endIndex + 1;
    if (i > 0) {
      const auto& previous = words[i - 1];
      const auto count = previous.baseIndexes.size();
      start = previous.startIndex + (count > neighborBases ? previous.baseIndexes[count - neighborBases] : 0);
    }
    if (i + 1 < words.size()) {
      const auto& next = words[i + 1];
      end = next.baseIndexes.size() > neighborBases ? next.startIndex + next.baseIndexes[neighborBases] : next.endIndex + 1;
    }
    windows.push_back({start, end, {}});
  }
  return windows;
}

} // namespace

double experimentalStretchCost(double naturalWidth, int targetWidth) {
  const double extension = (targetWidth - naturalWidth) / nuqta;
  return 8 * extension * extension / (static_cast<double>(targetWidth) / runtime::kFontSize);
}

ExperimentalFit fitExperimentalCandidate(hb_font_t* font, TextString text, int naturalWidth,
                                         int spaceWidth, int targetWidth, bool spacesFirst) {
  const auto line = runtime::analyzeLineForJust(std::move(text));
  const auto spaces = line.spaces.size();
  const double allowance = std::max(0, 250 - spaceWidth);
  Trial info;
  info.firstPassRate = 3 * nuqta / std::max(1.0, allowance);
  info.font = font;
  info.desiredWidth = runtime::kFontSize / (static_cast<double>(runtime::kFontSize) / targetWidth);
  const double initial = naturalWidth + (spacesFirst ? allowance * spaces : 0);
  info.textLineWidth = initial;
  if (initial < info.desiredWidth) {
    info.layoutResult.resize(line.wordInfos.size());
    info.stretchWindows = stretchWindows(line.wordInfos);
    applyExperimentalJust(line, info);
  }
  auto& result = info.fit;
  result.residual = targetWidth - naturalWidth - (info.textLineWidth - initial);
  if (spaces) {
    const double ratio = result.residual / (spaces * std::max(1.0, allowance));
    result.spaceCost = spaces * ratio * ratio * ratio;
    result.residual = 0;
  }
  if (!result.residual) result.stretchCost = experimentalStretchCost(naturalWidth, targetWidth);
  for (const auto& [position, features] : info.fontFeatures) {
    const auto start = static_cast<unsigned>(position);
    for (const auto& feature : features)
      result.features.push_back({hb_tag_from_string(feature.name.c_str(), -1),
                                 static_cast<unsigned>(feature.value), start, start + 1});
  }
  return std::move(result);
}

} // namespace digitalkhatt::justify
