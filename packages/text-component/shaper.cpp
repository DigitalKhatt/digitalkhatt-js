// SPDX-License-Identifier: MIT
// Live Madina shaping for paragraph measurement and drawing.
#include "GlyphVis.h"
#include "MPFont.h"
#include "OtLayout.h"
#include <digitalkhatt/core/tajweed/tajweed_service.h>
#include <digitalkhatt/project/GlyphSources.h>
#include <emscripten/bind.h>
#include <algorithm>
#include <fstream>
#include <list>
#include <memory>
#include <optional>
#include <set>
#include <stdexcept>

// Madina's existing plugin entry point is linked into this module.
extern "C" Automedina* font_create(OtLayout*, MPFont*, bool);

namespace {
using emscripten::val;
using Buffer = std::unique_ptr<hb_buffer_t, decltype(&hb_buffer_destroy)>;

// Madina's mark and mkmk lookups position ink without changing advances.
// Keep GSUB, cursive and kerning in the prefix scan. The final lines use
// the full positioning pass, including all mark attachment lookups.
constexpr hb_feature_t measureFeatures[] = {
  {HB_TAG('m','a','r','k'), 0, HB_FEATURE_GLOBAL_START, HB_FEATURE_GLOBAL_END},
  {HB_TAG('m','k','m','k'), 0, HB_FEATURE_GLOBAL_START, HB_FEATURE_GLOBAL_END},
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

class Madina final {
  MPFont source;
  std::unique_ptr<OtLayout> layout;
  std::unique_ptr<hb_font_t, decltype(&hb_font_destroy)> font{nullptr, hb_font_destroy};
  // A glyph's neutral outline is immutable for this font. Cache only these
  // paths, independent of size, color and positioning. Width variants
  // remain temporary and never keep a reference into the layout cache.
  val pathType = val::global("Path2D");
  std::map<hb_codepoint_t, val> paths;
  int standard;
  int spaceWidth;
  unsigned trials = 0;
  // Keep positions, never pointers to temporary glyph outlines. Drawing a
  // chosen line reuses exactly the shaping result scored by the planner.
  struct Entry {
    std::u16string text;
    int target;
    LineLayoutInfo line;
  };
  std::list<Entry> cache;

  void drawOutline(const GlyphLayoutInfo& info, const GlyphVis& glyph, const val& ctx) {
    if (pathType.isUndefined() || !info.parameters.isDefault()) {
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

  Buffer shape(std::u16string_view text, bool measuring = true) {
    Buffer buffer(hb_buffer_create(), hb_buffer_destroy);
    auto* b = buffer.get();
    hb_buffer_set_direction(b, HB_DIRECTION_RTL);
    hb_buffer_set_script(b, HB_SCRIPT_ARABIC);
    hb_buffer_set_language(b, hb_language_from_string("ar", -1));
    hb_buffer_set_cluster_level(b, HB_BUFFER_CLUSTER_LEVEL_MONOTONE_CHARACTERS);
    hb_buffer_add_utf16(b, reinterpret_cast<const uint16_t*>(text.data()), text.size(), 0, text.size());
    if (measuring) hb_shape(font.get(), b, measureFeatures, std::size(measureFeatures));
    else hb_shape(font.get(), b, nullptr, 0);
    return buffer;
  }

  int measure(std::u16string_view text) {
    const auto b = shape(text);
    unsigned count;
    const auto* pos = hb_buffer_get_glyph_positions(b.get(), &count);
    int total = 0;
    for (unsigned i = 0; i < count; ++i) total += pos[i].x_advance;
    return total;
  }

  const LineLayoutInfo& fitted(const std::u16string& text, int target) {
    if (target < 0) throw std::invalid_argument("Invalid line measure");
    for (auto it = cache.begin(); it != cache.end(); ++it) {
      if (it->target != target || it->text != text) continue;
      cache.splice(cache.begin(), cache, it);
      return cache.front().line;
    }
    if (++trials == 128) {
      layout->clearAlternates();
      trials = 0;
    }
    if (cache.size() >= 96) cache.pop_back();
    // A zero target means a natural (ragged) last line. Going through the
    // justification policy at the measured width can trigger rounding or
    // optional shrink features even when no adjustment was requested.
    if (!target) {
      LineLayoutInfo line{};
      const auto b = shape(text, false);
      unsigned n;
      const auto* info = hb_buffer_get_glyph_infos(b.get(), &n);
      const auto* pos = hb_buffer_get_glyph_positions(b.get(), nullptr);
      while (n > 0) {
        --n;
        GlyphLayoutInfo g{};
        g.codepoint = info[n].codepoint;
        g.cluster = info[n].cluster;
        g.parameters = layout->glyphParameters(info[n]);
        g.x_advance = pos[n].x_advance;
        g.x_offset = pos[n].x_offset;
        g.y_offset = pos[n].y_offset;
        line.currentLineWidth += g.x_advance;
        line.glyphs.push_back(std::move(g));
      }
      cache.push_front({text, target, std::move(line)});
      return cache.front().line;
    }
    const LineToJustify input{text, target, LineJustification::Distribute, LineType::Line};
    // Inherit the font's stretch policy. "standard" is a named declarative
    // shrink policy, independent of the legacy ShrinkType selector.
    auto page = layout->justifyPage(1, target, {input}, false, false,
        HB_BUFFER_CLUSTER_LEVEL_MONOTONE_CHARACTERS,
        {JustType::DeclPolicy, JustStyle::XScale, ShrinkType::None, -1, standard}, "");
    // Preserve the component's safeguard on very sparse lines. The caller
    // can leave the remainder ragged, or scale a prescribed single line.
    auto& line = page.front();
    for (auto& g : line.glyphs) {
      if (text[g.cluster] == u' ' && g.x_advance > spaceWidth + 300) {
        line.currentLineWidth -= g.x_advance - spaceWidth - 300;
        g.x_advance = spaceWidth + 300;
      }
    }
    cache.push_front({text, target, std::move(line)});
    return cache.front().line;
  }

  // Highlight changed bases by comparing against the unadjusted shape.
  // Kerning, distributed spaces and dependent vowel marks are not sites.
  std::set<unsigned> adjusted(const std::u16string& text, const LineLayoutInfo& line) {
    auto original = shape(text);
    unsigned n;
    auto* info = hb_buffer_get_glyph_infos(original.get(), &n);
    auto* pos = hb_buffer_get_glyph_positions(original.get(), nullptr);
    std::set<unsigned> sites;
    for (const auto& g : line.glyphs) {
      if (!g.x_advance || text[g.cluster] == u' ') continue;
      while (n && (info[n-1].cluster < unsigned(g.cluster) || !pos[n-1].x_advance)) --n;
      if (!n || info[n-1].cluster != unsigned(g.cluster)) {
        sites.insert(g.cluster);
        continue;
      }
      const auto& base = info[--n];
      if (base.codepoint != unsigned(g.codepoint) || layout->glyphParameters(base) != g.parameters)
        sites.insert(g.cluster);
    }
    return sites;
  }

  int drawLine(const std::u16string& text, val line, val context, val highlight,
               const digitalkhatt::TajweedMap& colors) {
    static const std::map<std::string, std::string> palette = {
      {"green","#00a650"}, {"tafkim","#006694"}, {"lgray","#b4b4b4"}, {"lkalkala","#00adef"},
      {"red1","#c38a08"}, {"red2","#f47216"}, {"red3","#ec008c"}, {"red4","#8c0000"}};
    const int target = line["target"].as<int>();
    const auto& result = fitted(text, target);
    std::set<unsigned> sites;
    if (!highlight.isUndefined()) {
      if (target) sites = adjusted(text, result);
      line.set("applied", unsigned(sites.size()));
    }
    double ascent = 0, descent = 0;
    for (const auto& g : result.glyphs) {
      auto* glyph = layout->getGlyph(g);
      if (!glyph || !glyph->mpPath()) continue;
      ascent = std::max(ascent, double(g.y_offset + glyph->bbox.ury));
      descent = std::max(descent, double(-g.y_offset - glyph->bbox.lly));
    }
    auto ctx = context(ascent, descent, result.currentLineWidth);
    ctx.call<void>("scale", 1, -1);
    int advance = 0;
    for (const auto& g : result.glyphs) {
      advance += g.x_advance;
      auto* glyph = layout->getGlyph(g);
      if (!glyph || !glyph->mpPath()) continue;
      ctx.call<void>("save");
      ctx.call<void>("translate", g.x_offset - advance, g.y_offset);
      if (!sites.empty() && g.x_advance > 0 && sites.contains(g.cluster))
        ctx.set("fillStyle", highlight);
      else if (const auto color = colors.find(g.cluster); color != colors.end() && palette.contains(color->second))
        ctx.set("fillStyle", palette.at(color->second));
      drawOutline(g, *glyph, ctx);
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
    standard = layout->compiledJustificationCatalog.value().shrinkPolicyIndex("standard");
    if (standard < 0) throw std::runtime_error("Missing Madina standard shrink policy");
    spaceWidth = measure(u" ");
  }

  int advance(const std::u16string& text) { return measure(text); }

  val fit(const std::u16string& text, int target) {
    const auto& line = fitted(text, target);
    int spaces = 0, total = 0;
    for (const auto& glyph : line.glyphs) {
      if (text[glyph.cluster] == u' ' && glyph.x_advance > 0) {
        ++spaces;
        total += glyph.x_advance;
      }
    }
    auto metrics = val::object();
    metrics.set("width", line.currentLineWidth);
    metrics.set("spaces", spaces);
    metrics.set("extraSpace", total - spaces * spaceWidth);
    metrics.set("spaceWidth", spaces ? double(total) / spaces : 0);
    return metrics;
  }

  // A paragraph measurement can be sliced only at safe cluster boundaries.
  // A negative entry tells the planner to shape that span independently.
  val boundaryWidths(const std::u16string& text, val offsets) {
    return scanWidths(text, offsets, std::nullopt);
  }

  val prefixWidths(const std::u16string& text, val ends, int limit) {
    return scanWidths(text, ends, limit);
  }

 private:
  val scanWidths(const std::u16string& text, val ends, std::optional<int> limit) {
    const auto buffer = shape(text);
    unsigned i;
    const auto* infos = hb_buffer_get_glyph_infos(buffer.get(), &i);
    const auto* pos = hb_buffer_get_glyph_positions(buffer.get(), nullptr);
    int advance = 0;
    std::vector<int> widths;
    for (unsigned end : emscripten::convertJSArrayToNumberVector<unsigned>(ends)) {
      if (end > text.size()) throw std::out_of_range("Invalid prefix end");
      while (i && infos[i-1].cluster < end) advance += pos[--i].x_advance;
      const bool safe = !end || end == text.size() ||
          (i && infos[i-1].cluster == end &&
           !(hb_glyph_info_get_glyph_flags(&infos[i-1]) & HB_GLYPH_FLAG_UNSAFE_TO_BREAK));
      if (safe) widths.push_back(advance);
      else if (limit) widths.push_back(measure(std::u16string_view(text).substr(0, end)));
      else widths.push_back(-1);
      if (limit && widths.back() > *limit) break;
    }
    return val::array(widths);
  }

 public:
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
    return widths;
  }
};
} // namespace

EMSCRIPTEN_BINDINGS(dkayah) {
  emscripten::class_<Madina>("Madina")
    .constructor<std::string>()
    .function("advance", &Madina::advance)
    .function("boundaryWidths", &Madina::boundaryWidths)
    .function("prefixWidths", &Madina::prefixWidths)
    .function("fit", &Madina::fit)
    .function("draw", &Madina::draw);
}
