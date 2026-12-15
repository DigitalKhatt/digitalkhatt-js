// The two DP searches prune against nonnegative lower bounds.
export function validatePolicy(policy) {
  const number = x => Number.isFinite(x) && x >= 0;
  const name = s => typeof s === 'string' && !!s;
  const list = a => Array.isArray(a) && a.length > 0;
  if (!(policy?.nuqta > 0 && policy.spaceAllowance > 0) ||
      ![policy.nuqta, policy.spaceAllowance, policy.spaceWeight, policy.stretchWeight,
        policy.existing?.sameSubword, policy.existing?.otherSubword].every(number) ||
      !Array.isArray(policy.rules)) throw new TypeError('Invalid glyph policy units or weights');
  for (const rule of policy.rules) {
    if (!name(rule?.id) || !list(rule.match) || rule.match.length > 2 ||
        !rule.match.every(slot => list(slot) && slot.every(name)) ||
        !list(rule.steps) || !rule.steps.every(number) ||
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
export function opportunities(bases, policy, measure) {
  const sites = [];
  let subword = 0;
  const groups = bases.map((g, i) => {
    if (i && !(joinsNext(bases[i - 1]) && joinsPrevious(g))) ++subword;
    return subword;
  });
  for (const [i, first] of bases.entries()) {
    const rule = policy.rules.find(r => r.match.every((names, k) =>
      groups[i + k] === groups[i] && names.includes(bases[i + k].name)));
    if (!rule) continue;
    const join = rule.match.length === 2;
    const second = join && bases[i + 1];
    const to = rule.replace?.[first.name] ?? (join ? first.name : first.name + '.expa');
    let contextCost = 0;
    for (const [j, g] of bases.entries()) {
      if (!extended(g)) continue;
      contextCost += groups[i] === groups[j] ? policy.existing.sameSubword : policy.existing.otherSubword;
    }
    const edits = [edit(first, to, 1, 0)];
    if (join) edits.push(edit(second, second.name, 0, rule.ratio ?? 1));
    sites.push({ rule, edits, steps: rule.steps, subword: groups[i], contextCost });
  }

  if (!sites.length) return [];
  const gains = measure(sites);
  const choices = [];
  let index = 0;
  for (const { rule, edits, steps, subword, contextCost } of sites) {
    const [open, linear, quadratic] = rule.cost;
    for (const step of steps) {
      const gain = gains[index++];
      if (!(gain > 0)) continue;
      const length = gain / policy.nuqta;
      const cost = open + linear * length + quadratic * length ** 2 + contextCost;
      choices.push({ rule: rule.id, kind: edits.length === 2 ? 'kashida' : 'alternate', subword,
        step, gain, length, cost, contextCost,
        edits: edits.map(e => ({ ...e, left: step * e.left, right: step * e.right })) });
    }
  }
  if (index !== gains.length) throw new Error('Incomplete glyph measurements');
  return choices;
}

export function spacingCost(remaining, spaces, policy) {
  if (!spaces) return remaining ? Infinity : 0;
  return policy.spaceWeight * spaces * (remaining / (spaces * policy.spaceAllowance)) ** 3;
}

// Multiple-choice knapsack. Every transition reads the previous word's
// frontier, never a state created for the current word. Thus even separate
// joining runs of a word can contribute at most one action between them.
export function fitWords(words, gap, spaces, policy, spacesFirst) {
  const budget = Math.max(0, gap - (spacesFirst ? spaces * policy.spaceAllowance : 0));
  const spacing = remaining => spacingCost(remaining, spaces, policy);
  let frontier = new Map([[0, { cost: 0 }]]);
  let upper = spacing(gap);
  for (const choices of words) {
    if (!choices.length) continue;
    const next = new Map(frontier); // No change to this word.
    for (const [gain, before] of frontier) {
      for (const choice of choices) {
        const sum = gain + choice.gain;
        const cost = before.cost + choice.cost;
        if (sum > budget || cost >= upper || cost >= (next.get(sum)?.cost ?? Infinity)) continue;
        next.set(sum, { cost, before, choice });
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
  if (!best) return null;
  const changes = [];
  for (let node = best.state; node.choice; node = node.before) changes.push(node.choice);
  return { changes: changes.reverse(), gain: best.gain, glyphCost: best.state.cost, spaceCost: best.spaceCost };
}
