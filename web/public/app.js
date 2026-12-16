const $ = (selector) => document.querySelector(selector);
const units = 7;

function escapeHTML(value) {
  return String(value ?? '').replace(/[&<>'"]/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;',
  }[character]));
}

function amount(value, digits = 2) {
  const n = Number(value ?? 0) / 10 ** units;
  return new Intl.NumberFormat('en-US', { maximumFractionDigits: digits }).format(n);
}

function address(value) {
  const text = String(value ?? '');
  return text ? `${text.slice(0, 5)}…${text.slice(-5)}` : '—';
}

function statusValue(value) {
  if (typeof value === 'number') return value;
  if (typeof value === 'string') return ({ Open: 0, Closed: 1, Funded: 2, Settled: 3 }[value] ?? Number(value));
  return Number(value?.tag ?? value?.value ?? 0);
}

function statusName(value) {
  return ['Open', 'Closed', 'Funded', 'Settled'][statusValue(value)] ?? 'Unknown';
}

function date(value) {
  if (!value) return '—';
  return new Date(Number(value) * 1000).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

function renderEpochs(epochs = []) {
  const list = $('#epoch-list');
  if (!epochs.length) { list.innerHTML = '<div class="empty-state">No epochs have been opened yet.</div>'; return; }
  list.innerHTML = epochs.slice().reverse().map((epoch) => {
    const name = statusName(epoch.status);
    const state = name.toLowerCase();
    return `<div class="epoch-row"><div class="epoch-dot ${state}">${escapeHTML(epoch.id)}</div><div><div class="status ${state}">${escapeHTML(name)}</div><div class="epoch-title">Epoch ${escapeHTML(epoch.id)}</div><div class="epoch-meta">Opened ${escapeHTML(date(epoch.opened_at))} · cap ${amount(epoch.cap)} RWA</div></div><div class="epoch-amount"><strong>${amount(epoch.total_units)} RWA</strong><div class="epoch-meta">${amount(epoch.claimed_units)} claimed</div></div></div>`;
  }).join('');
}

function renderNav(epochs = [], nav = {}) {
  const values = epochs.map((epoch) => Number(epoch.nav_used ?? 0)).filter(Boolean);
  if (nav?.value && !values.includes(Number(nav.value))) values.push(Number(nav.value));
  const chart = $('#nav-chart');
  if (!values.length) { chart.innerHTML = '<div class="empty-state">No attestations yet.</div>'; $('#nav-count').textContent = '0 points'; return; }
  const max = Math.max(...values, 1);
  chart.innerHTML = values.map((value, index) => `<div class="nav-bar" style="--h:${Math.max(12, value / max * 88)}%"><span>${amount(value)}</span></div>`).join('');
  $('#nav-count').textContent = `${values.length} point${values.length === 1 ? '' : 's'}`;
}

function renderBalances(balances = {}) {
  $('#balances').innerHTML = [['Vault RWA', balances.vaultRwa], ['Vault USDC', balances.vaultUsdc], ['Holder RWA', balances.holderRwa], ['Holder USDC', balances.holderUsdc], ['LP USDC', balances.lpUsdc]].map(([label, value]) => `<div class="balance-row"><span>${label}</span><strong>${amount(value)}</strong></div>`).join('');
  $('#vault-rwa').textContent = amount(balances.vaultRwa);
}

function renderBook(book = {}) {
  const markets = book.markets ?? [];
  const bids = markets.flatMap((market) => (market.bids ?? []).map((bid) => ({ ...bid, marketReceipt: market.receipt })));
  const active = bids.filter((bid) => bid.active !== false && Number(bid.usdc_remaining ?? 0) > 0);
  const best = active.slice().sort((a, b) => Number(b.price_bps) - Number(a.price_bps))[0];
  const depth = active.reduce((sum, bid) => sum + Number(bid.usdc_remaining ?? 0), 0);
  $('#book-best').textContent = best ? `${(Number(best.price_bps) / 100).toFixed(2)}%` : '—';
  $('#book-depth').textContent = amount(depth);
  $('#book-markets').textContent = markets.length;
  $('#bid-depth').textContent = amount(depth);
  $('#best-bid').textContent = best ? `${(Number(best.price_bps) / 100).toFixed(2)}% of par · ${active.length} active bid${active.length === 1 ? '' : 's'}` : 'No active market yet';
  $('#bid-table').innerHTML = active.length ? active.map((bid) => `<tr><td><strong>${escapeHTML(address(bid.marketReceipt ?? bid.receipt))}</strong></td><td>${(Number(bid.price_bps) / 100).toFixed(2)}%</td><td>${amount(bid.usdc_remaining)} USDC</td><td>${escapeHTML(address(bid.lp))}</td></tr>`).join('') : '<tr><td colspan="4" class="empty-cell">No bids posted yet.</td></tr>';
}

function renderFeed(run) {
  const feed = $('#feed');
  if (!run?.steps?.length) { feed.innerHTML = '<div class="empty-state" style="padding-left:27px">Scenario transactions will appear here with explorer links.</div>'; return; }
  feed.innerHTML = run.steps.slice().reverse().map((step) => {
    const failed = step.ok === false;
    const detail = step.expectedFailure ? `Expected ${step.expectedFailure.name} (#${step.expectedFailure.code})` : failed ? step.error?.message ?? 'Failed' : step.hash ? 'Confirmed on Stellar testnet' : 'On-chain read';
    const link = /^https:\/\/stellar\.expert\/explorer\/testnet\/tx\/[a-f0-9]{64}$/i.test(step.explorer ?? '') ? `<a href="${escapeHTML(step.explorer)}" target="_blank" rel="noreferrer">view tx ↗</a>` : '';
    return `<div class="feed-row ${failed ? 'feed-fail' : ''}"><span class="feed-check">${failed ? '×' : '✓'}</span><div class="feed-label">${escapeHTML(step.label)}<small>${escapeHTML(detail)}</small></div>${link}</div>`;
  }).join('');
}

function render(state) {
  $('#network-name').textContent = String(state.network ?? 'testnet').toUpperCase();
  const open = state.openEpochId !== null && state.openEpochId !== undefined && Number(state.openEpochId) !== 0;
  $('#vault-status').textContent = state.paused ? 'Paused' : open ? 'Epoch open' : 'Accepting';
  $('#vault-epoch').textContent = open ? `Epoch ${state.openEpochId} is collecting requests` : `Next epoch ${state.nextEpochId}`;
  $('#nav-value').textContent = state.nav?.value ? amount(state.nav.value) : '—';
  $('#state-time').textContent = `Updated ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  $('#vault-address').textContent = state.vault ?? '—'; $('#book-address').textContent = state.book?.contract ?? state.book ?? '—';
  $('#rail-status').textContent = state.paused ? 'Vault paused' : 'Live connection';
  $('.rail-status .live-dot').classList.toggle('offline', Boolean(state.paused));
  renderEpochs(state.epochs); renderNav(state.epochs, state.nav); renderBalances(state.balances); renderBook(state.book); renderFeed(state.lastRun);
}

async function loadState() {
  try { const response = await fetch('/api/state', { cache: 'no-store' }); if (!response.ok) throw new Error(`State request failed (${response.status})`); render(await response.json()); }
  catch (error) { $('#vault-status').textContent = 'Offline'; $('#vault-epoch').textContent = error.message; $('#rail-status').textContent = 'Connection unavailable'; $('.rail-status .live-dot').classList.add('offline'); showToast(error.message); }
}

async function runScenario(name, button) {
  document.querySelectorAll('[data-scenario]').forEach((item) => { item.disabled = true; });
  $('#scenario-state').textContent = `Running ${name}…`; button.classList.add('running');
  try { const response = await fetch(`/api/scenario/${name}`, { method: 'POST' }); const body = await response.json(); if (!response.ok) throw new Error(body.error ?? 'Scenario failed'); renderFeed(body); $('#scenario-state').className = 'scenario-state complete'; $('#scenario-state').innerHTML = '<span class="state-dot"></span> Complete'; showToast(`${name} scenario complete`); await loadState(); $('#activity').scrollIntoView({ behavior: 'smooth', block: 'start' }); }
  catch (error) { $('#scenario-state').className = 'scenario-state'; $('#scenario-state').innerHTML = '<span class="state-dot"></span> Scenario error'; showToast(error.message); }
  finally { document.querySelectorAll('[data-scenario]').forEach((item) => { item.disabled = false; item.classList.remove('running'); }); }
}

let toastTimer;
function showToast(message) { const toast = $('#toast'); toast.textContent = message; toast.classList.add('show'); clearTimeout(toastTimer); toastTimer = setTimeout(() => toast.classList.remove('show'), 4200); }

document.querySelectorAll('[data-scenario]').forEach((button) => button.addEventListener('click', () => runScenario(button.dataset.scenario, button)));
document.querySelectorAll('[data-copy]').forEach((button) => button.addEventListener('click', async () => { const value = $(`#${button.dataset.copy}`).textContent; try { await navigator.clipboard.writeText(value); showToast('Address copied'); } catch { showToast('Copy unavailable — select the address manually'); } }));
$('#refresh-button').addEventListener('click', async () => { $('#refresh-label').textContent = 'SYNCING'; $('#refresh-button svg').style.transform = 'rotate(180deg)'; await loadState(); $('#refresh-label').textContent = 'LIVE'; $('#refresh-button svg').style.transform = ''; });
$('#menu-button').addEventListener('click', () => $('#sidebar').classList.toggle('open'));
document.querySelectorAll('.side-nav a').forEach((link) => link.addEventListener('click', () => $('#sidebar').classList.remove('open')));
loadState();
setInterval(loadState, 30_000);
