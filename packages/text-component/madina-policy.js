// The first matching rule owns a site. Names are the actual Madina GSUB
// outputs, in reading order. A contextual suffix is significant.
const outgoing = [
  'behshape.init', 'behshape.medi', 'seen.init', 'seen.medi', 'sad.init', 'sad.medi',
  'meem.init', 'meem.medi', 'fehshape.init', 'fehshape.medi', 'ain.init', 'ain.medi',
  'hah.init', 'hah.medi', 'heh.init', 'heh.medi', 'tah.init', 'tah.medi',
];
const incoming = [
  'behshape.medi', 'behshape.fina', 'behshape.medi.beforenoon', 'noon.fina',
  'ain.medi', 'ain.fina', 'hah.medi', 'hah.fina', 'lam.medi', 'meem.medi',
  'fehshape.medi', 'feh.fina', 'qaf.fina', 'tah.medi', 'tah.fina',
];
const short = [0.5, 1, 1.5, 2];
const normal = [...short, 2.5, 3];
const lamHeh = [['lam.init', 'lam.medi'], ['heh.fina']];
// An alternate's first step is the substitution alone.
const alternate = [0, ...normal];

export const madina = {
  nuqta: 123.2,
  spaceAllowance: 150,
  maxExtraSpace: 300,
  // Explore lines up to 4% wider, then require a measured fit.
  maxShrink: 0.04,
  spaceWeight: 4,
  stretchWeight: 1.5,
  existing: { sameSubword: 2, otherSubword: 0.6 },
  // 'match' has one slot per base glyph. Each slot is a list of exact names.
  // Joins add the step to the first left axis and step * ratio to the second right axis.
  // Cost coefficients are [opening, linear, quadratic] in measured nuqtas.
  rules: [
    { id: 'medial-teeth', match: [
      ['behshape.medi', 'seen.medi', 'sad.medi'],
      ['behshape.medi', 'behshape.medi.beforenoon', 'meem.medi']],
      replace: { 'behshape.medi': 'behshape.medi.expa' },
      steps: normal, ratio: 1, cost: [0.20, 0.45, 0.17] },
    { id: 'final-ascender', match: [outgoing, ['alef.fina', 'dal.fina', 'lam.fina', 'heh.fina']],
      steps: normal, ratio: 0.5, cost: [0.35, 0.60, 0.20] },
    // Ordinary lam–heh can already carry an extension from GSUB. Keep
    // the adjustment modest and exclude the dedicated .allah forms.
    { id: 'lam-heh', match: lamHeh, steps: short, ratio: 0.5, cost: [1.25, 0.95, 0.35] },
    { id: 'final-meem', match: [[...outgoing, 'lam.init', 'lam.medi'], ['meem.fina']],
      steps: normal, ratio: 1, cost: [0.45, 0.65, 0.22] },
    { id: 'ordinary-join', match: [outgoing, incoming],
      steps: short, ratio: 1, cost: [0.90, 0.85, 0.28] },
    { id: 'wide-kaf', match: [['kaf.init', 'kaf.medi'], incoming],
      replace: { 'kaf.init': 'kaf.init.ii', 'kaf.medi': 'kaf.medi.ii' },
      steps: [0, ...short], ratio: 0.5, cost: [2.5, 1, 0.45] },
    { id: 'short-tail', match: [[
      'behshape.isol', 'behshape.fina', 'noon.isol', 'noon.fina', 'noon.fina.afterbeh',
      'kaf.fina', 'kaf.fina.afterlam']],
      replace: { 'noon.fina.afterbeh': 'noon.fina.expa.afterbeh' },
      steps: alternate, cost: [0.65, 0.65, 0.20] },
    { id: 'long-tail', match: [[
      'yehshape.isol', 'yehshape.fina', 'yehshape.fina.ii', 'yehshape.fina.afterbeh',
      'alefmaksura.isol', 'seen.isol', 'seen.fina', 'sad.isol', 'sad.fina',
      'feh.isol', 'feh.fina', 'qaf.isol', 'qaf.fina']],
      steps: [0, ...short], cost: [1.10, 0.85, 0.30] },
    // Contraction keeps the original forms. Shorten regular joins before
    // ascenders and bowls. Do not disturb ligatures or special contexts.
    { id: 'compact-join', shrink: true, match: [
      [...outgoing, 'lam.init', 'lam.medi'], incoming],
      steps: [0.125, 0.25, 0.375], cost: [0.45, 0.80, 1.2] },
    { id: 'compact-final', shrink: true, match: [
      outgoing, ['alef.fina', 'lam.fina', 'meem.fina', 'heh.fina']],
      steps: [0.125, 0.25], cost: [0.65, 1, 1.5] },
    { id: 'compact-lam-heh', shrink: true, match: lamHeh,
      steps: [0.125, 0.25], ratio: 0.5, cost: [1, 1.2, 1.8] },
    { id: 'compact-bowl', shrink: true, match: [['behshape.isol', 'qaf.isol']],
      steps: [0.25, 0.5, 0.75], cost: [0.8, 1.1, 1.8] },
  ],
};
