// The two DP searches prune against nonnegative lower bounds.
export function validatePolicy(policy) {
  const number = x => Number.isFinite(x) && x >= 0;
  const name = s => typeof s === 'string' && !!s;
  const list = a => Array.isArray(a) && a.length > 0;
  if (!(policy?.nuqta > 0 && policy.spaceAllowance > 0) ||
      ![policy.nuqta, policy.spaceAllowance, policy.spaceWeight, policy.stretchWeight,
        policy.existing?.sameSubword, policy.existing?.otherSubword].every(number) ||
      (policy.maxExtraSpace !== undefined && !number(policy.maxExtraSpace)) ||
      (policy.maxShrink !== undefined && !(number(policy.maxShrink) && policy.maxShrink <= 1)) ||
      !Array.isArray(policy.rules)) throw new TypeError('Invalid glyph policy units or weights');
  for (const rule of policy.rules) {
    if (!name(rule?.id) || !list(rule.match) || rule.match.length > 2 ||
        !rule.match.every(slot => list(slot) && slot.every(name)) ||
        !list(rule.steps) || !rule.steps.every(number) ||
        (rule.shrink !== undefined && typeof rule.shrink !== 'boolean') ||
        (rule.ratio !== undefined && !number(rule.ratio)) ||
        !list(rule.cost) || rule.cost.length !== 3 || !rule.cost.every(number) ||
        (rule.replace !== undefined && (!rule.replace || typeof rule.replace !== 'object' ||
          Array.isArray(rule.replace) || Object.entries(rule.replace).some(([from, to]) =>
            !rule.match[0].includes(from) || !name(to)))))
      throw new TypeError('Invalid glyph rule ' + rule?.id);
  }
}

// GSUB may already have lengthened a connection for its context. These
// extensions affect the cost, but are never reported as our own changes.
const extended = g => g.left > 0 || g.right > 0 || g.name.split('.').includes('expa');
const joinsNext = g => ['init', 'medi'].includes(g.name.split('.')[1]);
const joinsPrevious = g => ['medi', 'fina'].includes(g.name.split('.')[1]);

function edit(g, to, left, right) {
  return { cluster: g.cluster, from: g.name, to, left, right };
}

// Each result is one complete action. Both halves of a join are indivisible.
// The shaper measures every step of all matching sites in one call. The
// returned gains are ordered by site, then step, even for unavailable edits.
export function opportunities(bases, policy, measure, shrink = false) {
  const sites = [];
  let subword = 0;
  const groups = bases.map((g, i) => {
    if (i && !(joinsNext(bases[i - 1]) && joinsPrevious(g))) ++subword;
    return subword;
  });
  for (const [i, first] of bases.entries()) {
    const rule = policy.rules.find(r => !!r.shrink === shrink && r.match.every((names, k) =>
      groups[i + k] === groups[i] && names.includes(bases[i + k].name)));
    if (!rule) continue;
    const join = rule.match.length === 2;
    const second = join && bases[i + 1];
    const to = rule.replace?.[first.name] ?? (join || shrink ? first.name : first.name + '.expa');
    let contextCost = 0;
    for (const [j, g] of bases.entries()) {
      if (!extended(g)) continue;
      contextCost += groups[i] === groups[j] ? policy.existing.sameSubword : policy.existing.otherSubword;
    }
    const edits = [edit(first, to, 1, 0)];
    if (join) edits.push(edit(second, second.name, 0, rule.ratio ?? 1));
    const steps = shrink ? rule.steps.map(step => -step) : rule.steps;
    sites.push({ rule, edits, steps, subword: groups[i], contextCost });
  }

  if (!sites.length) return [];
  const gains = measure(sites);
  const choices = [];
  let index = 0;
  for (const { rule, edits, steps, subword, contextCost } of sites) {
    const [open, linear, quadratic] = rule.cost;
    for (const step of steps) {
      const gain = gains[index++];
      if (!Number.isFinite(gain) || !(shrink ? gain < 0 : gain > 0)) continue;
      const length = Math.abs(gain) / policy.nuqta;
      const cost = open + linear * length + quadratic * length ** 2 + contextCost;
      choices.push({ rule: rule.id, kind: shrink ? 'shrink' : edits.length === 2 ? 'kashida' : 'alternate', subword,
        step, gain, length, cost, contextCost,
        edits: edits.map(e => ({ ...e, left: step * e.left, right: step * e.right })) });
    }
  }
  if (index !== gains.length) throw new Error('Incomplete glyph measurements');
  return choices;
}

export function spacingCost(remaining, spaces, policy) {
  if (remaining < 0 || remaining > spaces * (policy.maxExtraSpace ?? Number.MAX_VALUE)) return Infinity;
  if (!spaces) return remaining ? Infinity : 0;
  return policy.spaceWeight * spaces * (remaining / (spaces * policy.spaceAllowance)) ** 3;
}

// Multiple-choice knapsack. Every transition reads the previous word's
// frontier, never a state created for the current word. Thus even separate
// joining runs of a word can contribute at most one action between them.
export function fitWords(words, gap, spaces, policy, spacesFirst, allowPartial = false) {
  const shrink = gap < 0;
  const reserve = spacesFirst ? Math.min(policy.spaceAllowance, policy.maxExtraSpace ?? Infinity) * spaces : 0;
  const budget = Math.max(0, gap - reserve);
  const spacing = remaining => spacingCost(remaining, spaces, policy);
  let frontier = new Map([[0, { cost: 0 }]]);
  let upper = spacing(gap);
  for (const [word, choices] of words.entries()) {
    if (!choices.length) continue;
    const next = new Map(frontier); // No change to this word.
    for (const [gain, before] of frontier) {
      // Once a contraction has cleared the deficit, further contractions
      // can only increase both the glyph and spacing costs.
      if (shrink && gain <= gap) continue;
      for (const choice of choices) {
        const sum = gain + choice.gain;
        const cost = before.cost + choice.cost;
        if ((choice.gain < 0) !== shrink || sum > budget || cost >= upper ||
            cost >= (next.get(sum)?.cost ?? Infinity)) continue;
        next.set(sum, { cost, before, choice, word });
        upper = Math.min(upper, cost + spacing(gap - sum));
      }
    }
    frontier = next;
  }
  let best = null;
  for (const [gain, state] of frontier) {
    const spaceCost = spacing(gap - gain);
    const score = state.cost + spaceCost;
    if (score < (best?.score ?? Infinity)) best = { state, gain, spaceCost, score };
  }
  // A prescribed line cannot move a word to the next row. When no exact
  // fit exists, keep the closest measured adjustment within the space limit.
  if (!best && allowPartial) {
    const limit = spaces * (policy.maxExtraSpace ?? Number.MAX_VALUE);
    for (const [gain, state] of frontier) {
      const extra = Math.max(0, Math.min(gap - gain, limit));
      const residual = Math.abs(gap - gain - extra);
      const spaceCost = spacing(extra);
      const score = state.cost + spaceCost;
      if (!best || residual < best.residual || (residual === best.residual && score < best.score))
        best = { state, gain, spaceCost, score, residual };
    }
  }
  if (!best) return null;
  const changes = [], indices = [];
  for (let node = best.state; node.choice; node = node.before) {
    changes.push(node.choice);
    indices.push(node.word);
  }
  return { changes: changes.reverse(), indices: indices.reverse(), gain: best.gain,
    glyphCost: best.state.cost, spaceCost: best.spaceCost };
}
