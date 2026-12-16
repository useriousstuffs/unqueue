// Hosted guided sandbox UI: browser-held throwaway keys, isolated vault/book,
// ten guided on-chain steps, live balances and explorer links.

import { generateSandboxKeypair, sandboxKeysSupported } from './sandbox-keys.js';

const STORAGE_KEY = 'unqueue.sandbox.v1';
const TOKEN_HEADER = 'x-unqueue-sandbox-token';
const EXPLORER_FALLBACK = 'https://stellar.expert/explorer/testnet';
const ROLE_ENV = {
  admin: 'DEMO_ADMIN_SECRET',
  agent: 'DEMO_AGENT_SECRET',
  rwaIssuer: 'DEMO_RWA_ISSUER_SECRET',
  usdcIssuer: 'DEMO_USDC_ISSUER_SECRET',
};
const units = 7;

const $ = (selector, root = document) => root.querySelector(selector);

function escapeHTML(value) {
  return String(value ?? '').replace(/[&<>'"]/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;',
  }[character]));
}

function formatUnits(value, digits = 2) {
  const n = Number(value ?? 0) / 10 ** units;
  return new Intl.NumberFormat('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(Number.isFinite(n) ? n : 0);
}

function shortAddress(value) {
  const text = String(value ?? '');
  return text ? `${text.slice(0, 5)}…${text.slice(-5)}` : '—';
}

function shortHash(hash) {
  const text = String(hash ?? '');
  return text ? `${text.slice(0, 8)}…${text.slice(-6)}` : '';
}

function formatTime(seconds) {
  if (!seconds) return '—';
  return new Date(Number(seconds) * 1000).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  });
}

function safeExplorer(url) {
  const text = String(url ?? '');
  return /^https:\/\/stellar\.expert\/explorer\/testnet\/(tx|account|contract)\/[A-Za-z0-9]+$/.test(text)
    ? text
    : null;
}

function loadRecord() {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (
      !parsed
      || typeof parsed.token !== 'string'
      || typeof parsed.holderSecret !== 'string'
      || typeof parsed.lpSecret !== 'string'
      || typeof parsed.holderPublic !== 'string'
      || typeof parsed.lpPublic !== 'string'
    ) {
      return null;
    }
    return {
      ...parsed,
      txs: Array.isArray(parsed.txs) ? parsed.txs : [],
    };
  } catch {
    return null;
  }
}

const state = {
  meta: null,
  metaError: null,
  record: loadRecord(),
  sessionData: null,
  busy: false,
  provisioning: false,
  runningStep: null,
  stepError: null,
  notice: null,
  statusOverride: null,
  chainNowAtSync: 0,
  lastSyncAt: 0,
  pollErrorShown: false,
  cutoffRefreshPending: false,
  storageWarned: false,
};

let toastTimer;
function showToast(message) {
  const toast = $('#toast');
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => toast.classList.remove('show'), 4200);
}

function persistRecord() {
  try {
    if (!state.record) {
      localStorage.removeItem(STORAGE_KEY);
      return;
    }
    localStorage.setItem(STORAGE_KEY, JSON.stringify(state.record));
  } catch {
    if (!state.storageWarned) {
      state.storageWarned = true;
      showToast('localStorage unavailable — keys stay in this tab only');
    }
  }
}

function clearRecord() {
  state.record = null;
  try {
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing else to clear.
  }
}

function appendTxs(record, txs) {
  if (!record || !Array.isArray(txs)) return;
  const existing = new Set(record.txs.map((tx) => `${tx?.hash ?? ''}|${tx?.label ?? ''}`));
  for (const tx of txs) {
    if (!tx) continue;
    const key = `${tx.hash ?? ''}|${tx.label ?? ''}`;
    if (existing.has(key)) continue;
    existing.add(key);
    record.txs.push({ label: tx.label ?? 'Transaction', hash: tx.hash ?? null, explorer: tx.explorer ?? null });
  }
}

async function api(pathname, { method = 'GET', token = null, body = null } = {}) {
  const headers = {};
  if (token) headers[TOKEN_HEADER] = token;
  if (body) headers['content-type'] = 'application/json';
  const response = await fetch(pathname, {
    method,
    headers,
    body: body ? JSON.stringify(body) : undefined,
    cache: 'no-store',
  });
  let payload = null;
  try {
    payload = await response.json();
  } catch {
    payload = null;
  }
  if (!response.ok) {
    const message = payload?.error ?? `Request failed (${response.status})`;
    const error = new Error(message);
    error.status = response.status;
    error.details = payload?.details ?? null;
    error.retryAfterMs = payload?.retryAfterMs
      ?? payload?.details?.retryAfterMs
      ?? (Number(response.headers.get('retry-after')) * 1000 || null);
    throw error;
  }
  return payload;
}

function applyMetaFields(response) {
  if (!response) return;
  state.meta = {
    ...(state.meta ?? {}),
    ready: Boolean(response.ready),
    secrets: response.secrets ?? state.meta?.secrets ?? {},
    steps: response.steps ?? state.meta?.steps ?? [],
    amounts: response.amounts ?? state.meta?.amounts ?? {},
    cutoffSeconds: response.cutoffSeconds ?? state.meta?.cutoffSeconds,
    ttlSeconds: response.ttlSeconds ?? state.meta?.ttlSeconds,
    explorer: response.explorer ?? state.meta?.explorer ?? EXPLORER_FALLBACK,
  };
}

function applyStatus(text, mode) {
  const box = $('#sandbox-status');
  if (!box) return;
  box.dataset.mode = mode;
  const label = $('#sandbox-status-text');
  if (label) label.textContent = text;
}

function renderStatus() {
  renderNotice();
  if (state.statusOverride && state.statusOverride.expiresAt > Date.now()) {
    applyStatus(state.statusOverride.text, state.statusOverride.mode);
    return;
  }
  state.statusOverride = null;
  let text = 'Checking sandbox…';
  let mode = '';
  if (state.provisioning) {
    text = 'Provisioning testnet accounts and contracts (~45s)…';
    mode = 'running';
  } else if (state.runningStep) {
    const step = state.sessionData?.progress?.steps?.find((item) => item.name === state.runningStep);
    text = `Confirming ${step?.short ?? 'step'} on testnet…`;
    mode = 'running';
  } else if (!state.meta) {
    text = state.metaError ? 'Sandbox offline' : 'Checking sandbox…';
    mode = state.metaError ? 'error' : '';
  } else if (!state.meta.ready) {
    text = 'Sandbox unavailable';
    mode = 'error';
  } else if (!state.record || !state.sessionData) {
    text = 'Ready to start';
    mode = '';
  } else if (state.sessionData.progress?.complete) {
    text = 'Complete — epoch settled';
    mode = 'complete';
  } else if (state.sessionData.progress?.expired) {
    text = 'Deposit window expired';
    mode = 'error';
  } else if (state.sessionData.progress?.waitingStep) {
    text = 'Waiting for epoch cutoff';
    mode = 'waiting';
  } else if (state.sessionData.progress?.nextStep) {
    const step = state.sessionData.progress.steps.find((item) => item.name === state.sessionData.progress.nextStep);
    text = `Session live — next: ${step?.short ?? step?.title ?? 'run step'}`;
    mode = 'live';
  } else {
    text = 'Session live';
    mode = 'live';
  }
  applyStatus(text, mode);
}

function setTransientStatus(text, mode = 'live', durationMs = 6000) {
  state.statusOverride = {
    text,
    mode,
    expiresAt: Number.isFinite(durationMs) ? Date.now() + durationMs : Infinity,
  };
  renderStatus();
}

function setSandboxNotice(text, clearAfterMs = null) {
  const notice = { text };
  state.notice = notice;
  renderNotice();
  if (Number.isFinite(clearAfterMs) && clearAfterMs > 0) {
    setTimeout(() => {
      if (state.notice === notice) {
        state.notice = null;
        renderAll();
      }
    }, clearAfterMs);
  }
}

function renderNotice() {
  const element = $('#sandbox-notice');
  if (!element) return;
  let text = '';
  if (state.notice) {
    text = state.notice.text;
  } else if (state.meta && !state.meta.ready) {
    const missing = Object.entries(state.meta.secrets ?? {})
      .filter(([, value]) => value !== 'valid')
      .map(([role, value]) => `${ROLE_ENV[role] ?? role} (${value})`);
    text = `Sandbox writes are unavailable on this deployment: ${missing.join(', ')}. Add the missing server environment variables and redeploy; read-only state and stress-test preflights remain live.`;
  } else if (state.metaError) {
    text = `Sandbox API unavailable: ${state.metaError}`;
  }
  element.hidden = !text;
  element.textContent = text;
}

function renderButtons() {
  const start = $('#sandbox-start');
  const refresh = $('#sandbox-refresh');
  const ready = Boolean(state.meta?.ready);
  const arrow = '<svg class="icon" aria-hidden="true"><use href="#i-arrow-right"/></svg>';
  if (start) {
    start.disabled = !ready || state.busy || state.provisioning;
    start.innerHTML = state.provisioning
      ? 'Provisioning testnet…'
      : `${state.record ? 'Start fresh sandbox' : 'Start sandbox'} ${arrow}`;
  }
  if (refresh) {
    refresh.disabled = state.busy || state.provisioning;
    const label = refresh.querySelector('span');
    if (label) label.textContent = state.record ? 'Refresh state' : 'Re-check';
  }
  document.querySelectorAll('[data-sandbox-step]').forEach((button) => {
    button.disabled = state.busy || state.provisioning || !ready;
  });
  document.querySelectorAll('[data-sandbox-restart]').forEach((button) => {
    button.disabled = !ready || state.busy || state.provisioning;
  });
}

function renderSession() {
  const container = $('#sandbox-session');
  if (!container) return;
  const session = state.sessionData?.session;
  if (!state.record || !session) {
    container.innerHTML = '<div class="empty-state">No sandbox session yet. Start one to generate fresh testnet keys in this browser.</div>';
    return;
  }
  const explorer = state.meta?.explorer ?? EXPLORER_FALLBACK;
  const rows = [
    ['HOLDER · THROWAWAY', session.holder, `${explorer}/account/${session.holder}`, 'sandbox-holder-address'],
    ['LP · THROWAWAY', session.lp, `${explorer}/account/${session.lp}`, 'sandbox-lp-address'],
    ['VAULT · THIS SESSION', session.vault, `${explorer}/contract/${session.vault}`, 'sandbox-vault-address'],
    ['BOOK · THIS SESSION', session.book, `${explorer}/contract/${session.book}`, 'sandbox-book-address'],
  ];
  container.innerHTML = `<div class="sandbox-ids">${rows.map(([label, value, url, id]) => `<div class="sandbox-id-row">
    <span class="addr-label">${label}</span>
    <div class="sandbox-id-line">
      <code id="${id}" data-full="${escapeHTML(value)}" title="${escapeHTML(value)}">${escapeHTML(shortAddress(value))}</code>
      <button class="copy-button" type="button" data-sandbox-copy="${id}" aria-label="Copy ${escapeHTML(label.toLowerCase())} address" title="Copy address"><svg class="icon" aria-hidden="true"><use href="#i-copy"/></svg></button>
      <a class="sandbox-id-link" href="${escapeHTML(url)}" target="_blank" rel="noreferrer" aria-label="Open ${escapeHTML(label.toLowerCase())} on Stellar Expert">↗</a>
    </div>
  </div>`).join('')}</div>
  <div class="sandbox-session-meta"><span>Session expires <strong>${escapeHTML(formatTime(session.expiresAt))}</strong></span><span>Mock assets · Friendbot XLM</span></div>`;
}

function renderBalances() {
  const container = $('#sandbox-balances');
  const epochBox = $('#sandbox-epoch');
  if (!container || !epochBox) return;
  const snapshot = state.sessionData?.snapshot;
  if (!snapshot) {
    container.innerHTML = '<div class="empty-state">Balances appear after setup.</div>';
    epochBox.innerHTML = '';
    return;
  }
  const balances = snapshot.balances ?? {};
  const groups = [
    {
      label: 'Holder',
      rows: [['UNQRWA', balances.holderRwa, 'RWA'], ['UNQUSD', balances.holderUsdc, 'USDC'], ['Receipts', balances.holderReceipt, 'RCPT']],
    },
    {
      label: 'LP',
      rows: [['UNQUSD', balances.lpUsdc, 'USDC'], ['Receipts', balances.lpReceipt, 'RCPT']],
    },
    {
      label: 'Vault + book',
      rows: [['Vault UNQRWA', balances.vaultRwa, 'RWA'], ['Vault UNQUSD', balances.vaultUsdc, 'USDC'], ['Book escrow', balances.bookUsdc, 'USDC']],
    },
  ];
  container.innerHTML = groups.map((group) => `<div class="sandbox-balance-group">
    <div class="sandbox-balance-label"><span>${escapeHTML(group.label)}</span><i aria-hidden="true"></i></div>
    ${group.rows.map(([label, value, unit]) => `<div class="sandbox-balance-row"><span>${escapeHTML(label)}</span><strong>${formatUnits(value)}<small>${unit}</small></strong></div>`).join('')}
  </div>`).join('');

  const epoch = snapshot.epoch;
  const nav = snapshot.nav;
  if (!epoch) {
    epochBox.innerHTML = '<div class="sandbox-epoch-empty">Epoch 1 has not been opened yet.</div>';
    return;
  }
  const status = String(epoch.status ?? 'Open');
  const statusTail = status === 'Closed'
    ? 'Awaiting NAV + funding'
    : status === 'Funded'
      ? 'Claims open'
      : status === 'Settled'
        ? 'All receipts redeemed'
        : '';
  epochBox.innerHTML = `<div class="sandbox-epoch-top">
    <span class="sandbox-epoch-status" data-status="${escapeHTML(status)}">${escapeHTML(status)}</span>
    <span class="sandbox-epoch-id">EPOCH 01</span>
    <span class="sandbox-cutoff" ${status === 'Open' ? 'id="sandbox-cutoff"' : ''}>${escapeHTML(statusTail)}</span>
  </div>
  <div class="sandbox-epoch-grid">
    <div><span>Locked RWA</span><strong>${formatUnits(epoch.totalUnits)}</strong></div>
    <div><span>Funded USDC</span><strong>${formatUnits(epoch.payout)}</strong></div>
    <div><span>NAV</span><strong>${Number(epoch.navUsed) > 0 ? formatUnits(epoch.navUsed) : nav?.value ? formatUnits(nav.value) : '—'}</strong></div>
    <div><span>Claimed USDC</span><strong>${formatUnits(epoch.claimedUsdc)}</strong></div>
  </div>`;
  renderLiveTimers();
}

function renderSteps() {
  const container = $('#sandbox-steps');
  const progressBox = $('#sandbox-progress');
  if (!container) return;
  if (state.provisioning) {
    if (progressBox) progressBox.innerHTML = '<strong>…</strong><span>provisioning</span>';
    container.innerHTML = `<div class="sandbox-provisioning">
      <span class="sandbox-spinner" aria-hidden="true"></span>
      <div><strong>Deploying your session vault and discount book.</strong>
      <p>Generating throwaway keys, funding accounts through Friendbot, minting mock UNQRWA and UNQUSD, and authorizing the new contracts. This usually takes 40–60 seconds on Stellar testnet.</p></div>
    </div>`;
    return;
  }
  const progress = state.sessionData?.progress;
  const steps = progress?.steps
    ?? (state.meta?.steps ?? []).map((step) => ({ ...step, status: 'preview', waitUntil: null, note: null }));
  if (!steps.length) {
    container.innerHTML = '<div class="empty-state">Loading the guided path…</div>';
    if (progressBox) progressBox.innerHTML = '<strong>0/10</strong><span>steps complete</span>';
    return;
  }
  const done = steps.filter((step) => step.status === 'done').length;
  if (progressBox) progressBox.innerHTML = `<strong>${done}/${steps.length}</strong><span>steps complete</span>`;

  container.innerHTML = steps.map((step, index) => {
    const status = step.status ?? 'preview';
    const signer = step.signer === 'holder'
      ? 'Your holder key'
      : step.signer === 'lp'
        ? 'Your LP key'
        : 'Server-signed';
    const mark = status === 'done'
      ? '✓'
      : status === 'ready'
        ? '→'
        : status === 'waiting'
          ? '◷'
          : status === 'expired'
            ? '×'
            : String(index + 1).padStart(2, '0');
    let action = '';
    if (status === 'ready') {
      const running = state.runningStep === step.name;
      action = `<button class="btn sandbox-step-button" type="button" data-sandbox-step="${escapeHTML(step.name)}" ${state.busy || state.provisioning || !state.meta?.ready ? 'disabled' : ''}>${running ? 'Confirming on testnet…' : 'Run step <span aria-hidden="true">→</span>'}</button>`;
    } else if (status === 'waiting') {
      const remaining = progress?.waitRemaining
        ?? Math.max(0, Number(step.waitUntil ?? 0) - Number(state.sessionData?.snapshot?.chainNow ?? 0));
      action = `<button class="btn sandbox-step-button is-waiting" type="button" disabled data-sandbox-wait="${escapeHTML(step.name)}">Waiting for cutoff · ${Math.max(0, Math.ceil(remaining))}s</button>`;
    } else if (status === 'expired') {
      action = `<button class="btn sandbox-step-button is-expire" type="button" data-sandbox-restart ${state.busy || state.provisioning || !state.meta?.ready ? 'disabled' : ''}>Start fresh sandbox →</button>`;
    } else if (status === 'done') {
      action = '<span class="sandbox-step-result">Confirmed</span>';
    } else if (status === 'locked') {
      action = '<span class="sandbox-step-result is-locked">Locked</span>';
    }
    const note = status === 'expired' && step.note
      ? `<p class="sandbox-step-note is-error">${escapeHTML(step.note)}</p>`
      : '';
    const errorExplorer = safeExplorer(state.stepError?.explorer);
    const error = state.stepError?.name === step.name
      ? `<p class="sandbox-step-note is-error">${escapeHTML(state.stepError.message)}${errorExplorer ? ` <a href="${escapeHTML(errorExplorer)}" target="_blank" rel="noreferrer">Failed tx ↗</a>` : ''}</p>`
      : '';
    return `<article class="sandbox-step" data-status="${escapeHTML(status)}">
      <span class="sandbox-step-mark" aria-hidden="true">${mark}</span>
      <div class="sandbox-step-body">
        <div class="sandbox-step-top"><span class="sandbox-step-index">${String(index + 1).padStart(2, '0')}</span><span class="sandbox-step-signer">${escapeHTML(signer)}</span></div>
        <h4>${escapeHTML(step.title)}</h4>
        <p>${escapeHTML(step.description)}</p>
        ${note}${error}
      </div>
      <div class="sandbox-step-action">${action}</div>
    </article>`;
  }).join('');
}

function renderTxs() {
  const container = $('#sandbox-txs');
  if (!container) return;
  const txs = state.record?.txs ?? [];
  if (!txs.length) {
    container.innerHTML = '<div class="empty-state">Setup and step transactions will print here with explorer links.</div>';
    return;
  }
  container.innerHTML = `<div class="sandbox-tx-list">${txs.slice().reverse().map((tx) => {
    const label = escapeHTML(tx?.label ?? 'Transaction');
    const hash = String(tx?.hash ?? '');
    const explorer = safeExplorer(tx?.explorer);
    const link = explorer
      ? `<a class="sandbox-tx-link" href="${escapeHTML(explorer)}" target="_blank" rel="noreferrer" aria-label="Open ${label} on Stellar Expert">${escapeHTML(shortHash(hash))} ↗</a>`
      : '<span class="sandbox-tx-read">—</span>';
    return `<div class="sandbox-tx"><span>${label}</span>${link}</div>`;
  }).join('')}</div>`;
}

function renderOutcome() {
  const badge = $('#sandbox-outcome-badge');
  const card = $('#sandbox-outcome');
  const complete = Boolean(state.sessionData?.progress?.complete);
  if (badge) {
    badge.textContent = complete ? 'Settled' : 'Pending';
    badge.dataset.complete = String(complete);
  }
  card?.classList.toggle('is-complete', complete);
}

function renderLiveTimers() {
  const progress = state.sessionData?.progress;
  if (!progress) return;
  if (!state.lastSyncAt) return;
  const chainNow = state.chainNowAtSync + (Date.now() - state.lastSyncAt) / 1000;
  document.querySelectorAll('[data-sandbox-wait]').forEach((button) => {
    const step = progress.steps.find((item) => item.name === button.dataset.sandboxWait);
    if (!step?.waitUntil) return;
    const remaining = Math.max(0, Math.ceil(Number(step.waitUntil) - chainNow));
    button.textContent = remaining > 0 ? `Waiting for cutoff · ${remaining}s` : 'Cutoff reached — refreshing…';
    if (remaining <= 0 && !state.cutoffRefreshPending) {
      state.cutoffRefreshPending = true;
      setTimeout(() => {
        state.cutoffRefreshPending = false;
        poll();
      }, 900);
    }
  });
  const cutoff = $('#sandbox-cutoff');
  const epoch = state.sessionData?.snapshot?.epoch;
  if (cutoff && epoch && String(epoch.status) === 'Open') {
    const remaining = Math.max(0, Math.ceil(Number(epoch.cutOff) - chainNow));
    cutoff.textContent = remaining > 0
      ? `Deposit cutoff closes in ${remaining}s`
      : 'Deposit cutoff closed — close epoch when ready';
  }
}

function renderAll() {
  renderNotice();
  renderStatus();
  renderButtons();
  renderSession();
  renderBalances();
  renderSteps();
  renderTxs();
  renderOutcome();
  renderLiveTimers();
}

function applySessionResponse(response) {
  applyMetaFields(response);
  state.sessionData = {
    session: response.session,
    snapshot: response.snapshot,
    progress: response.progress,
  };
  state.chainNowAtSync = Number(response.snapshot?.chainNow ?? 0);
  state.lastSyncAt = Date.now();
  state.stepError = null;
  state.cutoffRefreshPending = false;
  renderAll();
}

async function loadMeta() {
  try {
    const meta = await api('/api/sandbox/state');
    state.meta = meta;
    state.metaError = null;
  } catch (error) {
    state.meta = null;
    state.metaError = error.message ?? 'unreachable';
  }
}

function handleExpired(error) {
  clearRecord();
  state.sessionData = null;
  state.stepError = null;
  state.runningStep = null;
  state.busy = false;
  state.provisioning = false;
  const prefix = error?.status === 410
    ? 'Saved sandbox session expired.'
    : 'Sandbox session is no longer valid.';
  setSandboxNotice(`${prefix} Start a fresh sandbox.`);
  setTransientStatus('Session expired', 'error', 8000);
  renderAll();
}

async function startSandbox() {
  if (state.busy || state.provisioning) return;
  if (!state.meta?.ready) {
    await loadMeta();
    renderAll();
    return;
  }
  if (!sandboxKeysSupported()) {
    setSandboxNotice('WebCrypto Ed25519 is unavailable in this browser; use a modern browser over HTTPS or localhost.');
    renderStatus();
    return;
  }
  state.provisioning = true;
  state.busy = true;
  state.stepError = null;
  state.statusOverride = null;
  state.notice = null;
  state.pollErrorShown = false;
  renderAll();
  try {
    const holder = await generateSandboxKeypair();
    const lp = await generateSandboxKeypair();
    const response = await api('/api/sandbox/session', {
      method: 'POST',
      body: { holderSecret: holder.secret, lpSecret: lp.secret },
    });
    state.record = {
      token: response.token,
      holderSecret: holder.secret,
      holderPublic: holder.publicKey,
      lpSecret: lp.secret,
      lpPublic: lp.publicKey,
      txs: Array.isArray(response.txs) ? response.txs : [],
      createdAt: response.session?.createdAt ?? Math.floor(Date.now() / 1000),
    };
    persistRecord();
    state.provisioning = false;
    state.busy = false;
    applySessionResponse(response);
    setTransientStatus('Sandbox ready — open epoch 1', 'live', 6000);
    showToast('Fresh sandbox deployed on testnet');
  } catch (error) {
    state.provisioning = false;
    state.busy = false;
    if (error.status === 429) {
      const retryMs = error.retryAfterMs ?? 60_000;
      const seconds = Math.max(1, Math.ceil(retryMs / 1000));
      setSandboxNotice(`Sandbox rate limit reached — retry in ${seconds}s.`, retryMs);
      setTransientStatus(`Rate limited — retry in ${seconds}s`, 'error', retryMs);
    } else if (error.status === 500 && /DEMO_[A-Z_]+_SECRET/.test(error.message)) {
      await loadMeta();
      state.notice = null;
      showToast(error.message);
    } else {
      setSandboxNotice(error.message);
      setTransientStatus('Sandbox setup failed', 'error', 12_000);
      showToast(error.message);
    }
    renderAll();
  }
}

async function runStep(name) {
  if (state.busy || state.provisioning || !state.record) return;
  const stepState = state.sessionData?.progress?.steps?.find((step) => step.name === name);
  if (!stepState || stepState.status !== 'ready') return;
  const payload = {};
  if (stepState.signer === 'holder') payload.holderSecret = state.record.holderSecret;
  if (stepState.signer === 'lp') payload.lpSecret = state.record.lpSecret;

  state.busy = true;
  state.runningStep = name;
  state.stepError = null;
  state.statusOverride = null;
  state.notice = null;
  renderAll();

  let shouldRefresh = false;
  let expired = false;
  try {
    const response = await api(`/api/sandbox/step/${encodeURIComponent(name)}`, {
      method: 'POST',
      token: state.record.token,
      body: payload,
    });
    appendTxs(state.record, response.txs ?? []);
    persistRecord();
    state.busy = false;
    state.runningStep = null;
    applySessionResponse(response);
    if (response.progress?.complete) {
      setTransientStatus('Sandbox complete — epoch settled', 'complete', 12_000);
      showToast('Sandbox complete — 10 receipts settled');
    } else {
      setTransientStatus(`${stepState.short ?? stepState.title} confirmed`, 'live', 6000);
      showToast(`${stepState.title} confirmed on testnet`);
    }
  } catch (error) {
    state.busy = false;
    state.runningStep = null;
    if (error.status === 401 || error.status === 410) {
      expired = true;
      handleExpired(error);
    } else if (error.status === 422) {
      state.stepError = {
        name,
        message: error.message,
        explorer: error.details?.explorer ?? null,
      };
      const details = error.details;
      const code = details?.name ? `${details.name} (#${details.code})` : 'contract error';
      setTransientStatus(`Rejected on-chain: ${code}`, 'error', 12_000);
      showToast(error.message);
      renderAll();
    } else if (error.status === 409 && error.details?.status === 'waiting') {
      setTransientStatus('Waiting for the epoch cutoff', 'waiting', 6000);
      showToast('Cutoff not reached yet — wait for the countdown');
      shouldRefresh = true;
      renderAll();
    } else if (error.status === 403 || error.status === 400) {
      state.stepError = { name, message: error.message, explorer: null };
      setTransientStatus('Step input rejected', 'error', 10_000);
      showToast(error.message);
      renderAll();
    } else {
      setTransientStatus('Step failed', 'error', 12_000);
      showToast(error.message);
      renderAll();
    }
  } finally {
    if (!expired) renderButtons();
  }
  if (shouldRefresh) poll();
}

async function refreshState({ manual = false } = {}) {
  if (state.busy || state.provisioning) return;
  if (!state.meta?.ready) {
    await loadMeta();
    state.statusOverride = null;
    renderAll();
    if (manual) showToast(state.meta?.ready ? 'Sandbox ready' : 'Sandbox unavailable');
    return;
  }
  if (!state.record) {
    await loadMeta();
    state.statusOverride = null;
    renderAll();
    if (manual) showToast(state.meta?.ready ? 'Sandbox ready' : 'Sandbox unavailable');
    return;
  }
  if (manual) {
    const label = $('#sandbox-refresh span');
    if (label) label.textContent = 'Syncing…';
  }
  try {
    const response = await api('/api/sandbox/state', { token: state.record.token });
    state.pollErrorShown = false;
    state.statusOverride = null;
    state.notice = null;
    applySessionResponse(response);
    if (manual) showToast('Sandbox state synced');
  } catch (error) {
    if (error.status === 401 || error.status === 410) {
      handleExpired(error);
      return;
    }
    if (error.status >= 500) {
      await loadMeta();
      renderAll();
    }
    if (!state.pollErrorShown || manual) {
      state.pollErrorShown = true;
      showToast(`Sandbox refresh failed: ${error.message}`);
    }
    if (manual) setTransientStatus('Refresh failed', 'error', 5000);
  } finally {
    renderButtons();
  }
}

async function poll() {
  if (!state.record || state.busy || state.provisioning || !state.meta?.ready) return;
  if (typeof document !== 'undefined' && document.hidden) return;
  await refreshState({ manual: false });
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    showToast('Address copied');
  } catch {
    showToast('Copy unavailable — select the address manually');
  }
}

function bindEvents() {
  $('#sandbox-start')?.addEventListener('click', startSandbox);
  $('#sandbox-refresh')?.addEventListener('click', () => refreshState({ manual: true }));
  $('#sandbox')?.addEventListener('click', async (event) => {
    const copyButton = event.target.closest?.('[data-sandbox-copy]');
    if (copyButton) {
      const node = document.getElementById(copyButton.dataset.sandboxCopy);
      const value = node?.dataset.full ?? node?.textContent ?? '';
      if (value) await copyText(value);
      return;
    }
    const stepButton = event.target.closest?.('[data-sandbox-step]');
    if (stepButton) {
      await runStep(stepButton.dataset.sandboxStep);
      return;
    }
    const restartButton = event.target.closest?.('[data-sandbox-restart]');
    if (restartButton) await startSandbox();
  });
}

async function init() {
  bindEvents();
  renderAll();
  await loadMeta();
  if (state.record && state.meta?.ready) {
    setTransientStatus('Restoring saved sandbox…', 'running', 20_000);
    renderAll();
    await refreshState({ manual: false });
  } else {
    renderAll();
  }
  setInterval(poll, 5_000);
  setInterval(() => {
    renderLiveTimers();
    renderStatus();
  }, 1_000);
}

if (typeof document !== 'undefined') {
  init();
}
