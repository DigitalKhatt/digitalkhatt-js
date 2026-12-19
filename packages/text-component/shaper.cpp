// SPDX-License-Identifier: MIT
// Shared live Madina shaping for measurement, comparison and drawing.
#include "glyph-bindings.h"
#include "GlyphVis.h"
#include "MPFont.h"
#include "OtLayout.h"
#include <digitalkhatt/core/tajweed/tajweed_service.h>
#include <digitalkhatt/project/GlyphSources.h>
#include <emscripten/bind.h>
#include <hb-ot.h>
#include <algorithm>
#include <fstream>
#include <memory>
#include <set>
#include <stdexcept>
#ifdef DKAYAH_COMPARE
#include "comparison/ExperimentalLine.h"
#endif

// Madina's existing plugin entry point is linked into this module.
extern "C" Automedina* font_create(OtLayout*, MPFont*, bool);

namespace {
using emscripten::val;
using Buffer = std::unique_ptr<hb_buffer_t, decltype(&hb_buffer_destroy)>;

using glyphtex::Edit;

// Madina's mark and mkmk lookups position ink without changing advances.
// As in the Experimental measurement path, keep GSUB, cursive and kerning
// enabled. Final verification and drawing still use full positioning.
constexpr hb_feature_t measureFeatures[] = {
  {HB_TAG('m','a','r','k'), 0, HB_FEATURE_GLOBAL_START, HB_FEATURE_GLOBAL_END},
  {HB_TAG('m','k','m','k'), 0, HB_FEATURE_GLOBAL_START, HB_FEATURE_GLOBAL_END},
};

std::vector<Edit> editsFrom(val array) {
  std::vector<Edit> edits;
  for (unsigned i = 0, n = array["length"].as<unsigned>(); i < n; ++i) {
    const auto e = array[i];
    edits.push_back({e["cluster"].as<unsigned>(), e["from"].as<std::string>(),
                     e["to"].as<std::string>(), e["left"].as<double>(), e["right"].as<double>()});
  }
  return edits;
}

// Apply the same edits in trials and output. A cluster locates the slot, but
// its post-GSUB identity must still match, including contextual suffixes.
struct Changes {
  OtLayout& layout;
  std::span<const Edit> edits;
  bool complete = false;
  std::exception_ptr error;

  bool apply(hb_buffer_t* buffer) const {
    unsigned count;
    auto* glyphs = hb_buffer_get_glyph_infos(buffer, &count);
    for (const auto& e : edits) {
      const auto original = layout.glyphCodePerName.find(e.from);
      const auto target = layout.glyphCodePerName.find(e.to);
      if (original == layout.glyphCodePerName.end() || target == layout.glyphCodePerName.end()) return false;
      hb_glyph_info_t* match = nullptr;
      for (unsigned i = 0; i < count; ++i) {
        if (glyphs[i].cluster != e.cluster || glyphs[i].codepoint != original->second) continue;
        if (match) return false;
        match = &glyphs[i];
      }
      if (!match) return false;
      auto parameters = layout.glyphParameters(*match);
      const auto range = layout.expandableGlyphs.find(e.to);
      if (e.left || e.right) {
        if (range == layout.expandableGlyphs.end()) return false;
        const auto& limits = range->second;
        const auto left = parameters.lefttatweel + e.left;
        const auto right = parameters.righttatweel + e.right;
        if (e.left && !(left >= limits.minLeft && left <= limits.maxLeft)) return false;
        if (e.right && !(right >= limits.minRight && right <= limits.maxRight)) return false;
      }
      parameters.lefttatweel += e.left;
      parameters.righttatweel += e.right;
      match->codepoint = target->second;
      layout.setGlyphParameters(*match, parameters);
    }
    return true;
  }
};

void traceOutline(const MPGraphic* body, const val& ctx) {
  for (; body; body = body->next) {
    if (body->type != mp_fill_code || !body->path) continue;
    auto p = body->path;
    ctx.call<void>("moveTo", p->x_coord, p->y_coord);
    do {
      auto q = p->next;
      ctx.call<void>("bezierCurveTo", p->right_x, p->right_y, q->left_x, q->left_y, q->x_coord, q->y_coord);
      p = q;
    } while (p != body->path);
    if (p->data.types.left_type != mp_endpoint) ctx.call<void>("closePath");
  }
}

class Madina final : public glyphtex::Shaper {
  MPFont source;
  std::unique_ptr<OtLayout> layout;
  std::unique_ptr<hb_font_t, decltype(&hb_font_destroy)> font{nullptr, hb_font_destroy};
  // A glyph's neutral outline is immutable for this font. Cache only these
  // paths, independent of size, color and positioning. Width variants
  // remain temporary and never keep a reference into the layout cache.
  val pathType = val::global("Path2D");
  std::map<hb_codepoint_t, val> paths;
  size_t editCount = 0, renderCount = 0;

  void drawOutline(const hb_glyph_info_t& info, const GlyphVis& glyph, const val& ctx) {
    if (pathType.isUndefined() || !layout->glyphParameters(info).isDefault()) {
      ctx.call<void>("beginPath");
      traceOutline(glyph.mpPath(), ctx);
      ctx.call<void>("fill");
      return;
    }
    auto path = paths.find(info.codepoint);
    if (path == paths.end()) {
      path = paths.emplace(info.codepoint, pathType.new_()).first;
      traceOutline(glyph.mpPath(), path->second);
    }
    ctx.call<void>("fill", path->second);
  }

  Buffer shape(std::u16string_view text, std::span<const Edit> edits,
               std::span<const hb_feature_t> features = {}) {
    Buffer buffer(hb_buffer_create(), hb_buffer_destroy);
    auto* b = buffer.get();
    hb_buffer_set_direction(b, HB_DIRECTION_RTL);
    hb_buffer_set_script(b, HB_SCRIPT_ARABIC);
    hb_buffer_set_language(b, hb_language_from_string("ar", -1));
    hb_buffer_set_cluster_level(b, HB_BUFFER_CLUSTER_LEVEL_MONOTONE_CHARACTERS);
    hb_buffer_add_utf16(b, reinterpret_cast<const uint16_t*>(text.data()), text.size(), 0, text.size());
    Changes changes{*layout, edits};
    editCount += edits.size();
    if (!edits.empty()) {
      hb_buffer_set_post_gsub_func(b, [](hb_buffer_t* b, hb_font_t*, void* data) {
        auto& changes = *static_cast<Changes*>(data);
        try { changes.complete = changes.apply(b); }
        catch (...) { changes.error = std::current_exception(); }
      }, &changes, nullptr);
    }
    hb_shape(font.get(), b, features.data(), features.size());
    hb_buffer_set_post_gsub_func(b, nullptr, nullptr, nullptr);
    if (changes.error) std::rethrow_exception(changes.error);
    if (!edits.empty() && !changes.complete) buffer.reset();
    return buffer;
  }

  int measure(std::u16string_view text, std::span<const Edit> edits,
              std::span<const hb_feature_t> features) {
    const auto b = shape(text, edits, features);
    if (!b) return -1;
    unsigned count;
    const auto* pos = hb_buffer_get_glyph_positions(b.get(), &count);
    int total = 0;
    for (unsigned i = 0; i < count; ++i) total += pos[i].x_advance;
    return total;
  }

  int drawLine(const std::u16string& text, val line, val context, val highlight,
               const digitalkhatt::TajweedMap& colors) {
    static const std::map<std::string, std::string> palette = {
      {"green","#00a650"}, {"tafkim","#006694"}, {"lgray","#b4b4b4"}, {"lkalkala","#00adef"},
      {"red1","#c38a08"}, {"red2","#f47216"}, {"red3","#ec008c"}, {"red4","#8c0000"}};
    const auto edits = editsFrom(line["edits"]);
    std::set<unsigned> sites;
    for (const auto& e : edits) sites.insert(e.cluster);
    std::vector<hb_feature_t> features;
#ifdef DKAYAH_COMPARE
    if (!line["features"].isUndefined()) {
      const auto values = emscripten::convertJSArrayToNumberVector<unsigned>(line["features"]);
      for (size_t i = 0; i + 2 < values.size(); i += 3)
        features.push_back({values[i], values[i+1], values[i+2], values[i+2]+1});
      for (auto site : emscripten::convertJSArrayToNumberVector<unsigned>(line["sites"])) sites.insert(site);
    }
#endif
    const auto b = shape(text, edits, features);
    if (!b) throw std::runtime_error("The selected glyph context changed during rendering");
    unsigned count;
    const auto* infos = hb_buffer_get_glyph_infos(b.get(), &count);
    auto* pos = hb_buffer_get_glyph_positions(b.get(), nullptr);
    int width = 0;
    double ascent = 0, descent = 0;
    std::vector<unsigned> spaces;
    std::vector<GlyphVis*> outlines(count);
    for (unsigned i = count; i-- > 0;) {
      width += pos[i].x_advance;
      if (text[infos[i].cluster] == u' ' && pos[i].x_advance > 0) spaces.push_back(i);
      auto* g = layout->getGlyph(infos[i].codepoint, layout->glyphParameters(infos[i]));
      if (!g || !g->mpPath()) continue;
      outlines[i] = g;
      ascent = std::max(ascent, double(pos[i].y_offset + g->bbox.ury));
      descent = std::max(descent, double(-pos[i].y_offset - g->bbox.lly));
    }
    const int target = line["width"].as<int>();
    // Round cumulative advances, spreading fractional units across the line.
    const int64_t extra = target - width;
    for (int i = 0, n = spaces.size(); i < n; ++i)
      pos[spaces[i]].x_advance += int((i + 1) * extra / n - i * extra / n);
    auto ctx = context(ascent, descent, target);
    ctx.call<void>("scale", 1, -1);
    int advance = 0;
    for (unsigned i = count; i-- > 0;) {
      advance += pos[i].x_advance;
      if (!outlines[i]) continue;
      ctx.call<void>("save");
      ctx.call<void>("translate", pos[i].x_offset - advance, pos[i].y_offset);
      const auto cluster = infos[i].cluster;
      if (!highlight.isUndefined() && pos[i].x_advance > 0 && sites.contains(cluster))
        ctx.set("fillStyle", highlight);
      else if (const auto color = colors.find(cluster); color != colors.end() && palette.contains(color->second))
        ctx.set("fillStyle", palette.at(color->second));
      drawOutline(infos[i], *outlines[i], ctx);
      ctx.call<void>("restore");
    }
    return advance;
  }

public:
  explicit Madina(const std::string& project) {
    const auto read = [](const std::string& path) {
      std::ifstream file(path, std::ios::binary);
      if (!file) throw std::runtime_error("Cannot open " + path);
      return std::string{std::istreambuf_iterator<char>{file}, {}};
    };
    source.initialize("MPGUI:=1;" + read("mfplain.mp") + read("mpost.mp") + read("vmf.mp") + read(project), project);
    digitalkhatt::project::ProjectGlyphSources::load(project).registerWith(source);
    layout = std::make_unique<OtLayout>(&source, true, false, font_create);
    layout->useNormAxisValues = false;
    layout->complexChainFormat = feayy::complex_chain::checkedOutputFormat(2);
    layout->loadLookupFile("features.fea");
    font.reset(layout->createFont(1, true, true));
  }

  std::vector<glyphtex::Base> inspect(std::u16string_view text) override {
    std::vector<glyphtex::Base> bases;
    const auto b = shape(text, {}, measureFeatures);
    unsigned count;
    const auto* infos = hb_buffer_get_glyph_infos(b.get(), &count);
    const auto* pos = hb_buffer_get_glyph_positions(b.get(), nullptr);
    for (unsigned i = count; i-- > 0;) {
      const auto& info = infos[i];
      if (!pos[i].x_advance || hb_ot_layout_get_glyph_class(hb_font_get_face(font.get()), info.codepoint) == HB_OT_LAYOUT_GLYPH_CLASS_MARK) continue;
      const auto parameters = layout->glyphParameters(info);
      bases.push_back({layout->glyphNamePerCode.at(info.codepoint), info.cluster,
                       parameters.lefttatweel, parameters.righttatweel});
    }
    return bases;
  }

  int width(std::u16string_view text, std::span<const Edit> edits) override {
    return measure(text, edits, {});
  }

  val bases(const std::u16string& text) {
    auto result = val::array();
    for (const auto& base : inspect(text)) {
      auto item = val::object();
      item.set("name", base.name);
      item.set("cluster", base.cluster);
      item.set("left", base.left);
      item.set("right", base.right);
      result.call<void>("push", item);
    }
    return result;
  }

  int advance(const std::u16string& text, val edits) {
    return width(text, editsFrom(edits));
  }

  // Shape a batch once. In logical order, the cluster at the first
  // discarded space tells us whether the run can be split there. If a
  // lookup crosses that boundary, measure the isolated prefix instead.
  val prefixWidths(const std::u16string& text, val ends, int limit) {
    const auto buffer = shape(text, {}, measureFeatures);
    unsigned i;
    const auto* infos = hb_buffer_get_glyph_infos(buffer.get(), &i);
    const auto* pos = hb_buffer_get_glyph_positions(buffer.get(), nullptr);
    int advance = 0;
    std::vector<int> widths;
    for (unsigned end : emscripten::convertJSArrayToNumberVector<unsigned>(ends)) {
      if (end > text.size()) throw std::out_of_range("Invalid prefix end");
      while (i && infos[i-1].cluster < end) advance += pos[--i].x_advance;
      const bool safe = end == text.size() ||
          (i && infos[i-1].cluster == end &&
           !(hb_glyph_info_get_glyph_flags(&infos[i-1]) & HB_GLYPH_FLAG_UNSAFE_TO_BREAK));
      widths.push_back(safe ? advance : measure(std::u16string_view(text).substr(0, end), {}, measureFeatures));
      if (widths.back() > limit) break;
    }
    return val::array(widths);
  }

  // One call for all sites and steps of a word in its neighbour window.
  // Decode glyph identities once per site. Each step starts with the
  // original GSUB output, including zero-step substitutions.
  val trialWidths(const std::u16string& text, val sites) {
    std::vector<int> widths;
    for (unsigned i = 0, n = sites["length"].as<unsigned>(); i < n; ++i) {
      const auto site = sites[i];
      const auto unit = editsFrom(site["edits"]);
      auto edits = unit;
      for (double step : emscripten::convertJSArrayToNumberVector<double>(site["steps"])) {
        for (size_t j = 0; j < unit.size(); ++j) {
          edits[j].left = step * unit[j].left;
          edits[j].right = step * unit[j].right;
        }
        widths.push_back(measure(text, edits, measureFeatures));
      }
    }
    return val::array(widths);
  }

  val draw(val lines, val options, val contexts) {
    const auto n = lines["length"].as<unsigned>();
    std::vector<LineToJustify> inputs;
    for (unsigned i = 0; i < n; ++i)
      inputs.push_back({lines[i]["text"].as<std::u16string>(), 0, LineJustification::Distribute, LineType::Line});
    digitalkhatt::PageTajweedResult colors(n);
    if (options["tajweed"].isTrue())
      colors = digitalkhatt::tajweed::TajweedService().applyTajweedByPage(inputs, false);
    auto widths = val::array();
    for (unsigned i = 0; i < n; ++i)
      widths.set(i, drawLine(inputs[i].text, lines[i], contexts[i], options["highlightColor"], colors[i]));
    // Reuse the font's own temporary outlines across nearby resizes or
    // page turns. Only clear between renders, after releasing glyph pointers.
    if (++renderCount >= 32 || editCount >= 8192) {
      layout->clearAlternates();
      renderCount = editCount = 0;
    }
    return widths;
  }

#ifdef DKAYAH_COMPARE
private:
  std::unique_ptr<glyphtex::Planner> planner;

public:
  val plan(const std::u16string& text, int first, int full, val options, val policy) {
    // One immutable policy per renderer. Leave the reference planner and
    // its caches unallocated until a comparison actually requests them.
    if (!planner) planner = std::make_unique<glyphtex::Planner>(*this, bindings::policyFrom(policy));
    return bindings::toJS(planner->plan(text, first, full, options["justifyLast"].isTrue(),
                                        options["spacesFirst"].isTrue()), text);
  }

  val previous(const std::u16string& text, int first, int full, val options) {
    const auto plan = digitalkhatt::justify::breakExperimentalParagraph(font.get(), text, first, full,
        options["justifyLast"].isTrue(), options["spacesFirst"].isTrue());
    auto result = val::object(), lines = val::array();
    result.set("startsOnNewLine", plan.startsOnNewLine);
    result.set("cost", plan.cost);
    for (const auto& line : plan.lines) {
      auto item = val::object();
      item.set("start", unsigned(line.start));
      item.set("end", unsigned(line.end));
      item.set("text", text.substr(line.start, line.end - line.start));
      item.set("capacity", line.capacity);
      item.set("naturalWidth", line.naturalWidth);
      item.set("width", line.width);
      item.set("fallback", line.fallback);
      item.set("cost", line.fit.cost());
      item.set("applied", line.fit.applied);
      item.set("sites", val::array(line.fit.stretchSites));
      std::vector<unsigned> features;
      for (const auto& f : line.fit.features) features.insert(features.end(), {f.tag, f.value, f.start});
      item.set("features", val::array(features));
      item.set("edits", val::array());
      lines.call<void>("push", item);
    }
    result.set("lines", lines);
    return result;
  }
#endif
};
} // namespace

EMSCRIPTEN_BINDINGS(dkayah) {
  emscripten::class_<Madina>("Madina")
    .constructor<std::string>()
    .function("bases", &Madina::bases)
    .function("advance", &Madina::advance)
    .function("prefixWidths", &Madina::prefixWidths)
    .function("trialWidths", &Madina::trialWidths)
#ifdef DKAYAH_COMPARE
    .function("plan", &Madina::plan)
    .function("previous", &Madina::previous)
#endif
    .function("draw", &Madina::draw);
}
