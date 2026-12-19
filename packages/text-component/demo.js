import './main.js';

const byId = id => document.getElementById(id);
const width = byId('width');
const size = byId('size');
const current = byId('current');
const cpp = byId('cpp');
cpp.onchange = () => current.querySelector('dk-text').setAttribute('planner', cpp.checked ? 'cpp' : 'hybrid');
const previous = current.cloneNode(true);
previous.id = 'previous';
previous.querySelector('h2').textContent = byId('experimental').textContent;
previous.querySelector('details').remove();
previous.querySelector('p').removeAttribute('id');
previous.querySelector('footer').removeAttribute('id');
previous.querySelector('dk-text').setAttribute('policy', 'experimental');
const examples = [current, previous];
let preferredWidth = width.valueAsNumber;

function update() {
  const section = document.querySelector('section');
  const available = Math.floor(section.getBoundingClientRect().width
    - 2 * parseFloat(getComputedStyle(section).paddingInlineStart));
  width.max = available;
  width.value = Math.min(preferredWidth, available);
  byId('measure').value = width.value + ' px';
  byId('em').value = size.value + ' px';
  for (const panel of examples) {
    const paragraph = panel.querySelector('p');
    const ayah = panel.querySelector('dk-text');
    paragraph.style.width = width.value + 'px';
    ayah.style.fontSize = size.value + 'px';
    ayah.toggleAttribute('justify-last', byId('justify').checked);
    ayah.toggleAttribute('spaces-first', byId('spaces-first').checked);
    ayah.toggleAttribute('tajweed', byId('tajweed').checked);
    ayah.toggleAttribute('highlight-justification', byId('highlight').checked);
  }
}

for (const button of document.querySelectorAll('.switch button')) {
  button.onclick = () => {
    for (const sibling of button.parentElement.children)
      sibling.setAttribute('aria-pressed', sibling === button);
    if (button.parentElement.id === 'policies') {
      const article = document.querySelector('article');
      if (button.id === 'experimental') current.remove();
      else if (!current.isConnected) article.querySelector('form').after(current);
      if (button.id === 'glyph') previous.remove();
      else if (!previous.isConnected) article.append(previous);
    } else {
      for (const panel of examples) {
        panel.querySelector('p').classList.toggle('block', button.id === 'block');
        panel.querySelector('dk-text').toggleAttribute('block', button.id === 'block');
      }
    }
    update();
  };
}

function showChanges(lines) {
  const rows = lines.map((line, i) => {
    const row = document.createElement('div');
    row.className = 'record';
    const parts = [line.glyphCost, line.spaceCost, line.stretchCost].map(x => x.toFixed(2));
    row.textContent = 'Line ' + (i + 1) + ' · ' + line.cost.toFixed(2) + ' total · ' +
      parts[0] + ' glyphs + ' + parts[1] + ' spacing + ' + parts[2] + ' stretch';
    row.append(document.createElement('br'), line.naturalWidth + ' natural → ' +
      (line.width - line.extraSpace) + ' shaped + ' + line.extraSpace + ' spacing = ' +
      line.width + ' font units');
    const words = line.text.split(' ');
    for (const change of line.changes) {
      const word = document.createElement('bdi');
      word.textContent = words[change.word];
      const names = document.createElement('code');
      names.textContent = change.edits.map(g => {
        const glyph = g.from === g.to ? g.from : g.from + ' → ' + g.to;
        const axes = [g.left && 'left +' + g.left, g.right && 'right +' + g.right].filter(Boolean);
        return axes.length ? glyph + ' (' + axes.join(', ') + ')' : glyph;
      }).join(' + ');
      row.append(document.createElement('br'), word, names, ' · ' + change.rule + ' · +' +
        change.gain + ' units · cost ' + change.cost.toFixed(2));
    }
    return row;
  });
  byId('breakdown').replaceChildren(...rows);
}

for (const panel of examples) {
  panel.querySelector('dk-text').addEventListener('dk-layout', ({ detail }) => {
    const px = units => (units * size.valueAsNumber / 1000).toFixed(1) + ' px';
    const first = detail.startsOnNewLine ? 'Starts on a new line' : 'First line ' + px(detail.lines[0].capacity);
    panel.querySelector('footer').textContent = [first, 'Full width ' + width.value + ' px',
      detail.lines.length + ' lines', 'Cost ' + detail.cost.toFixed(2)].join('   ·   ');
    if (panel === current) {
      byId('policies').hidden = !detail.comparisonAvailable;
      cpp.parentElement.hidden = !detail.comparisonAvailable;
      showChanges(detail.lines);
    }
  });
}
// The first layout reports whether the loaded WASM build includes the comparison policy.
if (new URLSearchParams(location.search).get('policy') === 'experimental') {
  current.querySelector('dk-text').addEventListener('dk-layout', ({ detail }) => {
    if (detail.comparisonAvailable) byId('experimental').click();
  }, { once: true });
}

document.querySelector('form').oninput = event => {
  if (event.target === width) preferredWidth = width.valueAsNumber;
  update();
};
window.addEventListener('resize', update);
if (innerWidth < 660) size.value = 28;
update();
