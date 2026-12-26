import { parseDeployment } from './config.js';
import { ClaimController } from './claim.js';
import { describe } from './view.js';

function fillRows(document, list, pairs) {
  list.replaceChildren(...pairs.map(([term, value]) => {
    const row = document.createElement('div');
    const dt = document.createElement('dt');
    const dd = document.createElement('dd');
    dt.textContent = term;
    dd.textContent = value;
    row.append(dt, dd);
    return row;
  }));
  list.hidden = pairs.length === 0;
}

function render(document, view) {
  const $ = (id) => document.getElementById(id);
  $('claim').dataset.tone = view.tone;
  // Rewriting unchanged text would make screen readers repeat it.
  for (const [id, text] of [['status-title', view.title], ['status-body', view.body]]) {
    if ($(id).textContent !== text) $(id).textContent = text;
  }
  const button = $('action');
  button.textContent = view.button.label;
  button.disabled = view.button.action === null;
  button.dataset.action = view.button.action ?? '';
  fillRows(document, $('metadata'), view.metadata);
  fillRows(document, $('facts'), view.facts);
  $('links').replaceChildren(...view.links.map(({ label, href }) => {
    const li = document.createElement('li');
    const a = document.createElement('a');
    a.textContent = label;
    a.href = href;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    li.append(a);
    return li;
  }));
  $('links').hidden = view.links.length === 0;
}

export async function start(window) {
  const { document } = window;
  let deployment;
  try {
    const response = await window.fetch('./deployment.json', { cache: 'no-store' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    deployment = parseDeployment(await response.json());
  } catch {
    deployment = { error: 'deployment.json could not be read.' };
  }

  const controller = new ClaimController({
    deployment,
    onChange: (state) => render(document, describe(state, deployment)),
  });
  document.getElementById('action').addEventListener('click', (event) => {
    controller.act(event.currentTarget.dataset.action);
  });

  if (!deployment.address) return;
  if (window.ethereum) {
    controller.setProvider(window.ethereum);
    return;
  }
  // Some wallets arrive late or only announce themselves (EIP-6963). The first one is used.
  window.addEventListener('ethereum#initialized', () => window.ethereum && controller.setProvider(window.ethereum));
  window.addEventListener('eip6963:announceProvider', (event) => {
    if (event.detail?.provider) controller.setProvider(event.detail.provider);
  });
  window.dispatchEvent(new window.Event('eip6963:requestProvider'));
}

if (typeof window !== 'undefined') start(window);
