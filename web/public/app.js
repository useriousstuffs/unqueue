const $ = (selector) => document.querySelector(selector);
const units = 7;

function escapeHTML(value) {
  return String(value ?? '').replace(/[&<>'"]/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;',
  }[character]));
}

function formatUnits(value, digits = 2) {
  const n = Number(value ?? 0) / 10 ** units;
  return new Intl.NumberFormat('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(n);
}

function navAmount(value) {
  return (Number(value ?? 0) / 10 ** units).toFixed(2);
}

function address(value) {
  const text = String(value ?? '');
  return text ? `${text.slice(0, 5)}…${text.slice(-5)}` : '—';
}

function pad2(value) {
  return String(value ?? '').padStart(2, '0');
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

function renderTicket(epochs = []) {
  const epoch = epochs.at(-1);
  const stamp = $('#ticket-stamp');
  if (!epoch) {
    $('#ticket-epoch').textContent = '—';
    $('#ticket-number').textContent = 'NO. — / TESTNET';
    stamp.textContent = 'NO EPOCH';
    stamp.dataset.state = 'none';
    $('#ticket-rwa').textContent = '—';
    $('#ticket-usdc').textContent = '—';
    $('#ticket-usdc-label').textContent = 'USDC PAYOUT';
    $('#ticket-nav').textContent = '—';
    $('#ticket-claim').textContent = '—';
    $('#ticket-receipt').textContent = '—';
    return;
  }
  const name = statusName(epoch.status);
  const state = name.toLowerCase();
  const total = Number(epoch.total_units ?? 0);
  const claimed = Number(epoch.claimed_units ?? 0);
  const payout = Number(epoch.payout ?? 0);
  const claimedUsdc = Number(epoch.claimed_usdc ?? 0);
  const receipt = String(epoch.receipt ?? '');
  $('#ticket-epoch').textContent = pad2(epoch.id);
  $('#ticket-number').textContent = `NO. ${String(epoch.id).padStart(4, '0')} / TESTNET`;
  stamp.textContent = name;
  stamp.dataset.state = state;
  $('#ticket-rwa').innerHTML = `${formatUnits(total)}<small>RWA</small>`;
  if (name === 'Settled') {
    $('#ticket-usdc').innerHTML = `${formatUnits(claimedUsdc)}<small>USDC</small>`;
    $('#ticket-usdc-label').textContent = 'USDC PAID';
  } else if (name === 'Funded') {
    $('#ticket-usdc').innerHTML = `${formatUnits(payout)}<small>USDC</small>`;
    $('#ticket-usdc-label').textContent = 'USDC FUNDED';
  } else {
    $('#ticket-usdc').innerHTML = '—';
    $('#ticket-usdc-label').textContent = name === 'Open' ? 'AWAITING CUTOFF' : 'AWAITING FUNDING';
  }
  $('#ticket-nav').textContent = Number(epoch.nav_used) > 0 ? `${navAmount(epoch.nav_used)} USDC` : 'Pending';
  $('#ticket-claim').textContent = total > 0 ? `${Math.min(100, Math.round(claimed / total * 100))}%` : 'No deposits';
  const receiptNode = $('#ticket-receipt');
  receiptNode.textContent = receipt ? `${receipt.slice(0, 5)}…${receipt.slice(-5)}` : '—';
  receiptNode.title = receipt || 'No receipt address';
}

function renderEpochs(epochs = []) {
  const list = $('#epoch-list');
  if (!epochs.length) {
    list.innerHTML = '<div class="empty-state">No epochs have been opened yet.</div>';
    $('#epoch-summary').textContent = '0 epochs';
    return;
  }
  const settled = epochs.filter((epoch) => statusName(epoch.status) === 'Settled').length;
  const live = epochs.filter((epoch) => ['Open', 'Closed', 'Funded'].includes(statusName(epoch.status))).length;
  $('#epoch-summary').textContent = `${epochs.length} epochs · ${settled} settled · ${live} live`;
  const lifecycle = ['Open', 'Closed', 'Funded', 'Settled'];
  list.innerHTML = epochs.slice().reverse().map((epoch, index) => {
    const name = statusName(epoch.status);
    const state = name.toLowerCase();
    const total = Number(epoch.total_units ?? 0);
    const claimed = Number(epoch.claimed_units ?? 0);
    const claimProgress = total > 0 ? Math.min(100, Math.round(claimed / total * 100)) : 0;
    const stage = lifecycle.indexOf(name);
    const stages = lifecycle.map((label, stageIndex) => `<span class="epoch-stage ${stageIndex <= stage ? 'reached' : ''} ${stageIndex === stage ? 'current' : ''}"><i></i>${label}</span>`).join('');
    const outcome = name === 'Settled'
      ? `${formatUnits(epoch.claimed_usdc)} USDC paid`
      : name === 'Funded'
        ? `${formatUnits(epoch.payout)} USDC funded`
        : name === 'Closed' ? 'Awaiting NAV + funding' : 'Open for deposits';
    return `<article class="epoch-row ${state}${index === 0 ? ' latest' : ''}">
      <div class="epoch-id" aria-hidden="true"><span>EP</span><strong>${pad2(epoch.id)}</strong></div>
      <div class="epoch-main">
        <div class="epoch-top"><span class="status status-${state}">${escapeHTML(name)}${index === 0 ? '<b>latest</b>' : ''}</span><span class="epoch-date">Opened ${escapeHTML(date(epoch.opened_at))}</span></div>
        <div class="epoch-stages" role="group" aria-label="Epoch ${escapeHTML(epoch.id)} lifecycle">${stages}</div>
        <div class="epoch-meta">Cap ${formatUnits(epoch.cap)} RWA · ${total ? `${claimProgress}% claimed` : 'No deposits'}</div>
      </div>
      <div class="epoch-size"><span class="data-label">Size</span><strong>${formatUnits(epoch.total_units)}<small>RWA</small></strong></div>
      <div class="epoch-claim"><span class="data-label">Claimed</span><strong>${claimProgress}%</strong><div class="claim-meter" role="progressbar" aria-valuenow="${claimProgress}" aria-valuemin="0" aria-valuemax="100" aria-label="Epoch ${escapeHTML(epoch.id)} ${claimProgress}% claimed"><span style="width:${claimProgress}%"></span></div><small>${outcome}</small></div>
    </article>`;
  }).join('');
}

function renderNav(epochs = [], nav = {}) {
  const points = epochs.map((epoch) => ({
    value: Number(epoch.nav_used ?? 0),
    time: epoch.nav_as_of,
    epoch: epoch.id,
  })).filter((point) => point.value > 0);
  if (nav?.value && !points.some((point) => point.value === Number(nav.value) && point.time === nav.as_of)) points.push({ value: Number(nav.value), time: nav.as_of, epoch: epochs.length ? Number(epochs.at(-1).id) : 1, current: true });
  points.sort((a, b) => Number(a.time ?? 0) - Number(b.time ?? 0));
  const chart = $('#nav-chart');
  if (!points.length) {
    chart.innerHTML = '<div class="empty-state">No attestations yet.</div>';
    $('#nav-count').textContent = '0 points';
    $('#nav-axis').innerHTML = '<span>—</span><span>—</span><span>—</span>';
    $('#nav-x-axis').innerHTML = '';
    $('#nav-current-value').textContent = '—';
    $('#nav-change').className = '';
    $('#nav-change').textContent = 'Awaiting first attestation';
    $('#nav-asof').textContent = 'No attestation yet';
    $('#nav-attestations').innerHTML = '<tr><td colspan="4" class="empty-cell">No attestations yet.</td></tr>';
    return;
  }
  const values = points.map((point) => point.value / 10 ** units);
  const min = Math.min(...values);
  const max = Math.max(...values);
  const range = Math.max(max - min, .04);
  const top = max + range;
  const bottom = Math.max(0, min - range);
  const paddingBottom = parseFloat(getComputedStyle(chart).paddingBottom) || 0;
  const width = Math.max(200, Math.round(chart.clientWidth) || 760);
  const height = Math.max(160, Math.round(chart.clientHeight - paddingBottom) || 244);
  const padX = width < 420 ? 14 : 20;
  const padY = 18;
  const plotHeight = height - padY * 2;
  const epochNumbers = points.map((point) => Number(point.epoch)).filter(Number.isFinite);
  const firstEpoch = Math.min(...epochNumbers);
  const lastEpoch = Math.max(...epochNumbers);
  const epochSpan = Math.max(lastEpoch - firstEpoch, 1);
  const xFor = (point) => points.length === 1 ? width / 2 : padX + ((Number(point.epoch) - firstEpoch) / epochSpan) * (width - padX * 2);
  const yFor = (value) => padY + ((top - value) / (top - bottom)) * plotHeight;
  const coordinates = points.map((point) => ({ ...point, x: xFor(point), y: yFor(point.value / 10 ** units) }));
  const segments = coordinates.slice(0, -1).map((point, index) => {
    const next = coordinates[index + 1];
    return Number(next.epoch) - Number(point.epoch) === 1 ? `<path class="chart-line" d="M ${point.x.toFixed(2)} ${point.y.toFixed(2)} L ${next.x.toFixed(2)} ${next.y.toFixed(2)}"/>` : '';
  }).join('');
  const gaps = coordinates.slice(0, -1).map((point, index) => {
    const next = coordinates[index + 1];
    const missing = Number(next.epoch) - Number(point.epoch) - 1;
    if (missing <= 0) return '';
    const x = (point.x + next.x) / 2;
    return `<g class="chart-gap"><line x1="${x}" y1="${padY + 7}" x2="${x}" y2="${height - padY - 3}"/><text x="${x}" y="${height - padY - 12}" text-anchor="middle">${missing} epoch${missing === 1 ? '' : 's'} missing</text></g>`;
  }).join('');
  const grid = [0, 1, 2, 3, 4].map((index) => {
    const y = padY + index * (plotHeight / 4);
    return `<line class="chart-grid-line" x1="${padX}" y1="${y}" x2="${width - padX}" y2="${y}"/>`;
  }).join('');
  const baseline = 1 >= bottom && 1 <= top ? `<line class="chart-baseline" x1="${padX}" y1="${yFor(1)}" x2="${width - padX}" y2="${yFor(1)}"/><text class="chart-baseline-label" x="${padX + 6}" y="${yFor(1) - 7}">PAR · 1.00</text>` : '';
  const dots = coordinates.map((point, index) => `<g class="chart-point ${index === coordinates.length - 1 ? 'latest' : ''}" tabindex="0"><circle class="chart-point-halo" cx="${point.x}" cy="${point.y}" r="${index === coordinates.length - 1 ? 9 : 5}"/><circle class="chart-point-core" cx="${point.x}" cy="${point.y}" r="${index === coordinates.length - 1 ? 3.5 : 2.5}"/><title>${navAmount(point.value)} USDC / RWA · Epoch ${escapeHTML(point.epoch)} · ${date(point.time)}</title></g>`).join('');
  const latestLabel = `<text class="chart-latest-label" x="${Math.min(width - padX - 2, coordinates.at(-1).x)}" y="${Math.max(14, coordinates.at(-1).y - 16)}" text-anchor="end">Latest · ${navAmount(points.at(-1).value)} USDC</text>`;
  chart.innerHTML = `<svg class="nav-svg" viewBox="0 0 ${width} ${height}" role="img" aria-label="Net asset value attestations. Current value ${navAmount(points.at(-1).value)} USDC per RWA">${grid}${gaps}${baseline}${segments}${dots}${latestLabel}</svg>`;
  const axisValues = [top, (top + bottom) / 2, bottom];
  $('#nav-axis').innerHTML = axisValues.map((value) => `<span>${value.toFixed(2)}</span>`).join('');
  const candidates = points.length <= 6 ? points : [points[0], points[Math.floor(points.length / 2)], points.at(-1)];
  const lastPoint = points.at(-1);
  const minLabelGap = Math.min(74, width * .32);
  const labelPoints = [];
  for (const point of candidates) {
    if (point === lastPoint) continue;
    const x = xFor(point);
    if (labelPoints.some((kept) => Math.abs(xFor(kept) - x) < minLabelGap)) continue;
    labelPoints.push(point);
  }
  if (points.length > 1) {
    const lastX = xFor(lastPoint);
    while (labelPoints.length && Math.abs(lastX - xFor(labelPoints.at(-1))) < minLabelGap) labelPoints.pop();
  }
  labelPoints.push(lastPoint);
  $('#nav-x-axis').innerHTML = labelPoints.map((point) => `<span style="left:${xFor(point) / width * 100}%"><strong>${point.current ? 'Current' : `Epoch ${escapeHTML(point.epoch)}`}</strong><small>${escapeHTML(date(point.time))}</small></span>`).join('');
  const first = values[0];
  const latest = values.at(-1);
  const change = first ? ((latest - first) / first) * 100 : 0;
  $('#nav-current-value').innerHTML = `<strong>${latest.toFixed(2)}</strong><small>USDC</small>`;
  $('#nav-change').className = Math.abs(change) < .005 ? 'nav-flat' : change > 0 ? 'nav-positive' : 'nav-negative';
  $('#nav-change').textContent = Math.abs(change) < .005 ? '— 0.00% · unchanged' : `${change > 0 ? '↗' : '↘'} ${Math.abs(change).toFixed(2)}% since first attestation`;
  $('#nav-asof').textContent = `As of ${date(points.at(-1).time)}`;
  $('#nav-count').textContent = `${points.length} point${points.length === 1 ? '' : 's'}`;
  $('#nav-attestations').innerHTML = points.slice().reverse().map((point) => `<tr><td><strong>Epoch ${escapeHTML(point.epoch)}</strong></td><td>${navAmount(point.value)} USDC</td><td>${escapeHTML(date(point.time))}</td><td><span class="table-status">Recorded</span></td></tr>`).join('');
}

function renderBalances(balances = {}) {
  const groups = [
    { label: 'In the vault', rows: [['Vault RWA', balances.vaultRwa, 'RWA'], ['Vault USDC', balances.vaultUsdc, 'USDC']] },
    { label: 'Seeded wallet float', rows: [['Holder RWA', balances.holderRwa, 'RWA'], ['Holder USDC', balances.holderUsdc, 'USDC'], ['LP USDC', balances.lpUsdc, 'USDC']] },
  ];
  $('#balances').innerHTML = groups.map((group) => `<div class="balance-group"><div class="balance-group-label"><span>${group.label}</span><i aria-hidden="true"></i></div>${group.rows.map(([label, value, unit]) => `<div class="balance-row"><span>${label}</span><strong>${formatUnits(value)}<small>${unit}</small></strong></div>`).join('')}</div>`).join('');
  $('#vault-rwa').textContent = formatUnits(balances.vaultRwa);
}

function renderBook(book = {}) {
  const markets = book.markets ?? [];
  const bids = markets.flatMap((market) => (market.bids ?? []).map((bid) => ({ ...bid, marketReceipt: market.receipt })));
  const active = bids.filter((bid) => bid.active !== false && Number(bid.usdc_remaining ?? 0) > 0);
  const best = active.slice().sort((a, b) => Number(b.price_bps) - Number(a.price_bps))[0];
  const depth = active.reduce((sum, bid) => sum + Number(bid.usdc_remaining ?? 0), 0);
  const bookState = $('#book-state');
  $('#book-best').textContent = best ? `${(Number(best.price_bps) / 100).toFixed(2)}%` : '—';
  $('#book-depth').textContent = formatUnits(depth);
  $('#book-markets').textContent = pad2(markets.length);
  $('#bid-depth').textContent = formatUnits(depth);
  $('#best-bid').textContent = best ? `${(Number(best.price_bps) / 100).toFixed(2)}% of par · ${active.length} active bid${active.length === 1 ? '' : 's'}` : markets.length ? `${pad2(markets.length)} markets registered · no active bids` : 'No active market yet';
  $('#book-depth-label').textContent = active.length ? `${active.length} active bid${active.length === 1 ? '' : 's'}` : 'No active bids';
  $('#book-depth-bar').style.width = active.length ? '100%' : '0%';
  if (bookState) {
    bookState.className = `permission-pill ${active.length ? 'book-active' : 'book-empty'}`;
    bookState.innerHTML = `<span class="tiny-dot"></span> ${active.length ? 'ACTIVE MARKET' : 'NO ACTIVE BIDS'}`;
  }
  const hint = $('#registry-hint');
  if (hint) hint.textContent = active.length ? `${active.length} live bid${active.length === 1 ? '' : 's'}` : markets.length ? 'Registered · no escrowed bids' : 'No markets registered';
  const bidTable = $('#bid-table');
  bidTable.closest('.bid-table')?.classList.toggle('is-empty', !active.length);
  bidTable.innerHTML = active.length
    ? active.map((bid) => `<tr><td><strong>${escapeHTML(address(bid.marketReceipt ?? bid.receipt))}</strong></td><td>${(Number(bid.price_bps) / 100).toFixed(2)}%</td><td>${formatUnits(bid.usdc_remaining)} USDC</td><td>${escapeHTML(address(bid.lp))}</td></tr>`).join('')
    : `<tr><td colspan="4" class="book-empty-cell"><div class="book-empty"><span class="book-empty-mark" aria-hidden="true">≋</span><div><strong>No active bids</strong><p>${markets.length ? `${markets.length} receipt market${markets.length === 1 ? ' is' : 's are'} registered, waiting for escrowed USDC liquidity.` : 'Receipt markets appear here when the vault registers them.'}</p></div></div></td></tr>`;
  const registry = $('#market-registry');
  if (registry) {
    registry.innerHTML = markets.length ? markets.map((market, index) => {
      const marketBids = active.filter((bid) => (bid.marketReceipt ?? bid.receipt) === market.receipt);
      return `<div class="market-chip${marketBids.length ? ' has-bids' : ''}"><span class="market-index">M${pad2(index + 1)}</span><code title="${escapeHTML(market.receipt)}">${escapeHTML(address(market.receipt))}</code><span class="market-status">${marketBids.length ? `${marketBids.length} BID${marketBids.length === 1 ? '' : 'S'}` : 'NO BIDS'}</span></div>`;
    }).join('') : '<span class="registry-empty">No receipt markets registered yet.</span>';
  }
}

function shortHash(hash) { const text = String(hash ?? ''); return text ? `${text.slice(0, 8)}…${text.slice(-6)}` : ''; }

function runStamp(run) {
  const value = run?.finishedAt ?? run?.startedAt;
  if (!value) return '—';
  return new Date(value).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
}

function runDuration(run) {
  if (!run?.startedAt || !run?.finishedAt) return '';
  const seconds = Math.round((new Date(run.finishedAt) - new Date(run.startedAt)) / 1000);
  if (!Number.isFinite(seconds) || seconds < 0) return '';
  return seconds >= 60 ? `${Math.floor(seconds / 60)}m ${seconds % 60}s` : `${seconds}s`;
}

function renderFeed(run) {
  const feed = $('#feed');
  const meta = $('#feed-meta');
  if (!run?.steps?.length) {
    if (meta) meta.innerHTML = '<span class="data-badge">TESTNET</span>';
    feed.innerHTML = '<div class="feed-empty"><span class="feed-empty-mark" aria-hidden="true">≡</span><div><strong>No proof run yet</strong><p>Pick a stress test above. Every transaction, rejection and explorer link will print here.</p></div></div>';
    return;
  }
  const title = scenarioMeta[run.scenario]?.title ?? run.scenario ?? 'Scenario';
  const confirmed = run.steps.filter((step) => step.ok !== false && !step.expectedFailure).length;
  const expected = run.steps.filter((step) => step.expectedFailure).length;
  const failed = run.steps.filter((step) => step.ok === false).length;
  if (meta) meta.innerHTML = `<span class="feed-meta-run">${escapeHTML(title)} · ${escapeHTML(runStamp(run))}</span><span class="data-badge">TESTNET</span>`;
  const stats = [
    `${run.steps.length} step${run.steps.length === 1 ? '' : 's'}`,
    `${confirmed} confirmed`,
    expected ? `${expected} expected rejection${expected === 1 ? '' : 's'}` : '',
    failed ? `${failed} failed` : '',
    runDuration(run),
  ].filter(Boolean);
  const rows = run.steps.map((step, index) => {
    const kind = step.ok === false ? 'failed' : step.expectedFailure ? 'expected' : 'confirmed';
    const mark = kind === 'failed' ? '×' : kind === 'expected' ? '◇' : '✓';
    const detail = kind === 'failed'
      ? step.error?.message ?? 'Transaction failed'
      : kind === 'expected'
        ? `Expected ${step.expectedFailure.name} (#${step.expectedFailure.code}) · rejection is the proof`
        : step.hash ? 'Confirmed on Stellar testnet' : 'On-chain read';
    const explorer = /^https:\/\/stellar\.expert\/explorer\/testnet\/tx\/[a-f0-9]{64}$/i.test(step.explorer ?? '') ? step.explorer : null;
    const link = explorer
      ? `<a class="feed-link" href="${escapeHTML(explorer)}" target="_blank" rel="noreferrer" aria-label="Open transaction ${escapeHTML(shortHash(step.hash))} on Stellar Expert">${escapeHTML(shortHash(step.hash))} <b aria-hidden="true">↗</b></a>`
      : `<span class="feed-link feed-read">${step.hash ? escapeHTML(shortHash(step.hash)) : 'READ'}</span>`;
    return `<div class="feed-step ${kind}"><span class="feed-index" aria-hidden="true">${String(index + 1).padStart(2, '0')}</span><span class="feed-mark" aria-hidden="true">${mark}</span><div class="feed-label">${escapeHTML(step.label)}<small>${escapeHTML(detail)}</small></div>${link}</div>`;
  }).join('');
  feed.innerHTML = `<div class="feed-run"><span class="feed-run-stats">${stats.map((item) => `<span>${escapeHTML(item)}</span>`).join('')}</span></div><div class="feed-steps">${rows}</div>`;
}

const scenarioMeta = {
  normal: {
    title: 'Normal T+1',
    description: 'The complete path from a gated deposit to a settled claim.',
    stages: [['Epoch opened', ['Open epoch']], ['Receipt liquidity', ['deposits', 'Register receipt', 'posts', 'fills']], ['Epoch closed', ['Close epoch']], ['NAV + funding', ['Attest NAV', 'Fund epoch']], ['Claims settled', ['claims']]],
  },
  freeze: {
    title: 'Gate rollover',
    description: 'A frozen vault rejects new risk, then resumes after authorization returns.',
    stages: [['Epoch opened', ['Open epoch']], ['Gate denied', ['Frozen request']], ['Gate restored', ['Restore vault', 'after re-authorization']], ['Epoch closed', ['Close epoch']]],
  },
  clawback: {
    title: 'Freeze / clawback',
    description: 'A clawback creates a shortfall; the vault fails closed until restored.',
    stages: [['Inventory deposited', ['deposits before']], ['Shortfall detected', ['claws back', 'Shortfall request']], ['Balance restored', ['restores vault']], ['Epoch closed', ['Close epoch']]],
  },
  cap: {
    title: 'Capacity cap',
    description: 'The epoch accepts its limit and rejects the next unit on-chain.',
    stages: [['Epoch opened', ['Open epoch']], ['Capacity filled', ['Request to cap']], ['Overflow rejected', ['Cap overflow']], ['Epoch closed', ['Close epoch']]],
  },
  book: {
    title: 'Open book',
    description: 'A receipt market is registered, funded, and inspected without a wallet.',
    stages: [['Epoch opened', ['Open epoch']], ['Receipt deposited', ['deposits book']], ['Bid escrowed', ['escrows book']], ['Book read', ['Read bid']], ['Epoch closed', ['Close epoch']]],
  },
};

let activeScenario = null;

function ensureScenarioPanel() {
  let panel = $('#scenario-run-panel');
  if (!panel) {
    panel = document.createElement('div');
    panel.id = 'scenario-run-panel';
    panel.className = 'scenario-run-panel';
    panel.setAttribute('aria-live', 'polite');
    $('.scenario-grid')?.after(panel);
  }
  return panel;
}

function setScenarioState(label, mode = '') {
  const state = $('#scenario-state');
  state.className = `scenario-state${mode ? ` ${mode}` : ''}`;
  state.innerHTML = `<span class="state-dot" aria-hidden="true"></span> ${escapeHTML(label)}`;
}

function renderScenarioPanel(name, state = 'empty', run = null, error = '') {
  const panel = ensureScenarioPanel();
  if (!panel) return;
  if (state === 'empty') {
    panel.innerHTML = '<div class="run-empty"><span class="run-empty-mark" aria-hidden="true">↗</span><div><strong>Choose a stress test to inspect the proof.</strong><p>Each protocol stage and its public testnet evidence will print here.</p></div></div>';
    return;
  }
  const meta = scenarioMeta[name] ?? { title: name, description: 'Scenario execution path.', stages: [] };
  const steps = run?.steps ?? [];
  const completed = (needles) => steps.some((step) => needles.some((needle) => String(step.label ?? '').toLowerCase().includes(needle.toLowerCase())));
  const stageRows = meta.stages.map(([label, needles], index) => {
    const done = completed(needles);
    const stageState = done ? 'done' : state === 'running' && index === 0 ? 'active' : 'pending';
    return `<div class="run-stage ${stageState}"><span class="run-stage-mark" aria-hidden="true">${done ? '✓' : stageState === 'active' ? '·' : pad2(index + 1)}</span><span>${escapeHTML(label)}</span></div>`;
  }).join('');
  if (state === 'running') {
    panel.innerHTML = `<div class="run-panel-head"><div><span class="panel-label">RUNNING / ${escapeHTML(meta.title.toUpperCase())}</span><h3>Confirming on testnet.</h3><p>${escapeHTML(meta.description)}</p></div><span class="run-live"><i aria-hidden="true"></i> WAITING FOR CONFIRMATIONS</span></div><div class="run-stages">${stageRows}</div><div class="run-note">The server is executing the path and will return each confirmed step with its explorer link.</div>`;
    return;
  }
  const passed = steps.filter((step) => step.ok !== false).length;
  const failed = state === 'error';
  panel.innerHTML = `<div class="run-panel-head"><div><span class="panel-label">${failed ? 'STOPPED' : 'COMPLETED'} / ${escapeHTML(meta.title.toUpperCase())}</span><h3>${failed ? 'Scenario stopped.' : `${escapeHTML(meta.title)} verified.`}</h3><p>${escapeHTML(meta.description)}</p></div><span class="${failed ? 'run-failed' : 'run-complete'}"><i aria-hidden="true">${failed ? '×' : '✓'}</i> ${failed ? 'CHECK ERROR' : 'PUBLIC PROOF'}</span></div><div class="run-stages">${stageRows}</div>${failed ? `<div class="run-error">${escapeHTML(error)}</div>` : `<div class="run-result"><strong>${passed} protocol step${passed === 1 ? '' : 's'} returned</strong><a href="#activity">View transaction evidence <b aria-hidden="true">→</b></a></div>`}`;
}

let lastState = null;

function render(state) {
  lastState = state;
  $('#network-name').textContent = String(state.network ?? 'testnet').toUpperCase();
  const open = state.openEpochId !== null && state.openEpochId !== undefined && Number(state.openEpochId) !== 0;
  $('#vault-status').textContent = state.paused ? 'Paused' : open ? 'Epoch open' : 'Accepting';
  $('#vault-epoch').textContent = open ? `Epoch ${pad2(state.openEpochId)} is collecting requests` : `Next epoch ${pad2(state.nextEpochId)} · vault ready`;
  $('#nav-value').textContent = state.nav?.value ? navAmount(state.nav.value) : '—';
  $('#state-time').textContent = `Synced ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
  $('#vault-address').textContent = state.vault ?? '—';
  $('#book-address').textContent = state.book?.contract ?? state.book ?? '—';
  $('#rail-status').textContent = state.paused ? 'Vault paused' : 'Live connection';
  $('.rail-status .live-dot').classList.toggle('offline', Boolean(state.paused));
  renderTicket(state.epochs);
  renderEpochs(state.epochs);
  renderNav(state.epochs, state.nav);
  renderBalances(state.balances);
  renderBook(state.book);
  renderFeed(state.lastRun);
  if (!activeScenario && state.lastRun) renderScenarioPanel(state.lastRun.scenario, 'complete', state.lastRun);
}

async function loadState() {
  try {
    const response = await fetch('/api/state', { cache: 'no-store' });
    if (!response.ok) throw new Error(`State request failed (${response.status})`);
    render(await response.json());
  } catch (error) {
    $('#vault-status').textContent = 'Offline';
    $('#vault-epoch').textContent = error.message;
    $('#rail-status').textContent = 'Connection unavailable';
    $('.rail-status .live-dot').classList.add('offline');
    showToast(error.message);
  }
}

function prefersReducedMotion() {
  return window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
}

async function runScenario(name, button) {
  activeScenario = name;
  document.querySelectorAll('[data-scenario]').forEach((item) => {
    item.setAttribute('aria-pressed', String(item === button));
    item.classList.toggle('selected', item === button);
    item.disabled = true;
  });
  setScenarioState(`Running ${scenarioMeta[name]?.title ?? name}…`, 'running');
  button.classList.add('running');
  renderScenarioPanel(name, 'running');
  try {
    const response = await fetch(`/api/scenario/${name}`, { method: 'POST' });
    const body = await response.json();
    if (!response.ok) throw new Error(body.error ?? 'Scenario failed');
    renderFeed(body);
    renderScenarioPanel(name, 'complete', body);
    setScenarioState('Complete — proof ready', 'complete');
    showToast(`${scenarioMeta[name]?.title ?? name} scenario complete`);
    await loadState();
    $('#activity').scrollIntoView({ behavior: prefersReducedMotion() ? 'auto' : 'smooth', block: 'start' });
  } catch (error) {
    renderScenarioPanel(name, 'error', null, error.message);
    setScenarioState('Scenario error', 'error');
    showToast(error.message);
  } finally {
    activeScenario = null;
    document.querySelectorAll('[data-scenario]').forEach((item) => {
      item.disabled = false;
      item.classList.remove('running');
    });
  }
}

let toastTimer;
function showToast(message) {
  const toast = $('#toast');
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 4200);
}

function initScrollSpy() {
  const links = Array.from(document.querySelectorAll('.top-nav .nav-item'));
  const sections = links.map((link) => document.querySelector(link.getAttribute('href'))).filter(Boolean);
  const setActive = (id) => links.forEach((link) => link.classList.toggle('active', link.getAttribute('href') === `#${id}`));
  links.forEach((link) => link.addEventListener('click', () => setActive(link.getAttribute('href').slice(1))));
  if (!('IntersectionObserver' in window) || !sections.length) return;
  const visible = new Map();
  const observer = new IntersectionObserver((entries) => {
    entries.forEach((entry) => visible.set(entry.target.id, entry.isIntersecting ? entry.intersectionRatio : 0));
    let bestId = null;
    let bestRatio = 0;
    links.forEach((link) => {
      const id = link.getAttribute('href').slice(1);
      const ratio = visible.get(id) ?? 0;
      if (ratio > bestRatio) { bestId = id; bestRatio = ratio; }
    });
    if (bestId) setActive(bestId);
  }, { rootMargin: '-30% 0px -45% 0px', threshold: [0, .25, .5, 1] });
  sections.forEach((section) => observer.observe(section));
}

renderScenarioPanel();
initScrollSpy();
document.querySelectorAll('[data-scenario]').forEach((button) => button.addEventListener('click', () => runScenario(button.dataset.scenario, button)));
document.querySelectorAll('[data-copy]').forEach((button) => button.addEventListener('click', async () => {
  const value = $(`#${button.dataset.copy}`).textContent;
  try {
    await navigator.clipboard.writeText(value);
    showToast('Contract address copied');
  } catch {
    showToast('Copy unavailable — select the address manually');
  }
}));
$('#refresh-button').addEventListener('click', async () => {
  $('#refresh-label').textContent = 'SYNCING';
  $('#refresh-button svg').style.transform = 'rotate(180deg)';
  await loadState();
  $('#refresh-label').textContent = 'LIVE';
  $('#refresh-button svg').style.transform = '';
});
loadState();
setInterval(loadState, 30_000);
let navResizeTimer;
window.addEventListener('resize', () => {
  clearTimeout(navResizeTimer);
  navResizeTimer = setTimeout(() => { if (lastState) renderNav(lastState.epochs, lastState.nav); }, 120);
});
