import './main.js';

const byId = id => document.getElementById(id);
const width = byId('width');
const size = byId('size');
const current = byId('current');
const ayah = current.querySelector('dk-text');
const paragraph = byId('paragraph');
let preferredWidth = width.valueAsNumber;

function update() {
  const section = document.querySelector('section');
  const available = Math.floor(section.getBoundingClientRect().width
    - 2 * parseFloat(getComputedStyle(section).paddingInlineStart));
  width.max = available;
  width.value = Math.min(preferredWidth, available);
  byId('measure').value = width.value + ' px';
  byId('em').value = size.value + ' px';
  paragraph.style.width = width.value + 'px';
  ayah.style.fontSize = size.value + 'px';
  ayah.toggleAttribute('justify-last', byId('justify').checked);
  ayah.toggleAttribute('tajweed', byId('tajweed').checked);
  ayah.toggleAttribute('highlight-justification', byId('highlight').checked);
}

for (const button of document.querySelectorAll('.switch button')) {
  button.onclick = () => {
    for (const sibling of button.parentElement.children)
      sibling.setAttribute('aria-pressed', sibling === button);
    paragraph.classList.toggle('block', button.id === 'block');
    ayah.toggleAttribute('block', button.id === 'block');
    update();
  };
}

function showChanges(lines) {
  const rows = lines.map((line, i) => {
    const row = document.createElement('div');
    row.className = 'record';
    const fixed = n => n.toFixed(2);
    row.textContent = 'Line ' + (i + 1) + ' · ' + fixed(line.cost) + ' total · ' +
      fixed(line.stretchCost) + ' fit + ' + fixed(line.spaceCost) + ' spacing + ' +
      fixed(line.scaleCost) + ' residual';
    const text = document.createElement('bdi');
    text.lang = 'ar';
    text.textContent = line.text;
    const natural = line.naturalWidth === undefined ? '' : line.naturalWidth + ' natural → ';
    const change = line.width - (line.naturalWidth ?? line.width);
    const adjustment = line.cost === 0 ? '' :
      ' · ' + line.capacity + ' target · ' + Math.abs(change) +
      (change < 0 ? ' shrink' : ' stretch');
    row.append(document.createElement('br'), text, document.createElement('br'),
      natural + line.renderedWidth + ' fitted' + adjustment + ' · ' +
      (line.scaleX === undefined ? 'natural ending' : fixed(100 * line.scaleX) + '% horizontal scale') +
      (line.spaceWidth ? ' · ' + fixed(line.spaceWidth) + ' units per space' : ''));
    return row;
  });
  byId('breakdown').replaceChildren(...rows);
}

ayah.addEventListener('dk-layout', ({ detail }) => {
  const px = units => (units * size.valueAsNumber / 1000).toFixed(1) + ' px';
  const first = detail.startsOnNewLine ? 'Starts on a new line' : 'First line ' + px(detail.lines[0].capacity);
  byId('stats').textContent = [first, 'Full width ' + width.value + ' px',
    detail.lines.length + ' lines', 'Cost ' + detail.cost.toFixed(2)].join('   ·   ');
  showChanges(detail.lines);
});

document.querySelector('form').oninput = event => {
  if (event.target === width) preferredWidth = width.valueAsNumber;
  update();
};
window.addEventListener('resize', update);
if (innerWidth < 660) size.value = 28;
update();
