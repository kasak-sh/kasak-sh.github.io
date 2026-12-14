/*
 * Try-it demos for the open-source section.
 *
 * Each demo is a small JavaScript model of one library's rules. The libraries
 * themselves are Ruby and Python; nothing here is their code. The models are
 * kept free of the DOM so they can be tested with Node (see demos.test.js);
 * the page wiring is at the bottom and only runs in a browser.
 */
(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.Demos = api;
  if (typeof document !== 'undefined') api.mount(document);
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  /* ===================================================================== *
   * payout-reconciler: exact amounts, strict loading, per-currency totals  *
   * ===================================================================== */

  // Amounts are whole numbers of the smallest written unit, as BigInt, plus
  // the number of decimal places. No floating point anywhere.
  const AMOUNT = /^[+-]?\d+(\.\d+)?$/;

  function dec(text) {
    if (!AMOUNT.test(text)) return null;
    const negative = text[0] === '-';
    const [whole, fraction = ''] = text.replace(/^[+-]/, '').split('.');
    const units = BigInt(whole + fraction);
    return { units: negative ? -units : units, scale: fraction.length };
  }

  function aligned(a, b) {
    const scale = Math.max(a.scale, b.scale);
    const lift = (d) => d.units * 10n ** BigInt(scale - d.scale);
    return [lift(a), lift(b), scale];
  }
  const add = (a, b) => { const [x, y, scale] = aligned(a, b); return { units: x + y, scale }; };
  const subtract = (a, b) => { const [x, y, scale] = aligned(a, b); return { units: x - y, scale }; };
  const equal = (a, b) => { const [x, y] = aligned(a, b); return x === y; };

  function show(d) {
    const negative = d.units < 0n;
    let digits = (negative ? -d.units : d.units).toString();
    if (d.scale > 0) {
      digits = digits.padStart(d.scale + 1, '0');
      digits = digits.slice(0, -d.scale) + '.' + digits.slice(-d.scale);
    }
    return (negative ? '-' : '') + digits;
  }

  class LoadError extends Error {}

  // A strict reader for the demo's simple files: comma separated, a header
  // row, no quoting. Anything it cannot read exactly is an error with a line.
  function loadCsv(text, { idColumn, label, defaultCurrency = 'NOK' }) {
    let header = null;
    let idAt, amountAt, currencyAt;
    const rows = [];
    const lines = text.split(/\r?\n/);
    for (let index = 0; index < lines.length; index += 1) {
      const line = index + 1;
      const raw = lines[index];
      if (!raw.trim()) continue;
      if (raw.includes('"')) throw new LoadError(`${label}: line ${line}: quoted fields are not supported in this demo`);
      const cells = raw.split(',').map((cell) => cell.trim());

      if (!header) {
        header = cells;
        const missing = [idColumn, 'amount'].filter((name) => !header.includes(name));
        if (missing.length) throw new LoadError(`${label}: missing column(s) ${missing.join(', ')}; file has ${header.join(', ')}`);
        const repeated = [idColumn, 'amount', 'currency'].filter((name) => header.filter((h) => h === name).length > 1);
        if (repeated.length) throw new LoadError(`${label}: header repeats column(s) ${repeated.join(', ')}; cannot tell which one to read`);
        idAt = header.indexOf(idColumn);
        amountAt = header.indexOf('amount');
        currencyAt = header.indexOf('currency');
        continue;
      }

      if (cells.every((cell) => cell === '')) continue;
      if (cells.length !== header.length) {
        const hint = cells.length > header.length ? ' (an unquoted delimiter inside a value?)' : '';
        throw new LoadError(`${label}: line ${line}: expected ${header.length} fields, found ${cells.length}${hint}`);
      }
      const id = cells[idAt];
      if (!id) throw new LoadError(`${label}: line ${line}: empty transaction id`);
      const amount = dec(cells[amountAt]);
      if (!amount) throw new LoadError(`${label}: line ${line}: unparseable amount '${cells[amountAt]}'`);
      let currency = defaultCurrency;
      if (currencyAt >= 0) {
        currency = cells[currencyAt].toUpperCase();
        if (!currency) throw new LoadError(`${label}: line ${line}: empty currency`);
      }
      rows.push({ id, amount, currency, row: line });
    }
    if (!header) throw new LoadError(`${label}: file is empty: expected a CSV header row`);
    return rows;
  }

  function reconcile(provider, ledger) {
    const findings = [];
    const totalsFor = (rows) => {
      const totals = new Map();
      for (const txn of rows) totals.set(txn.currency, add(totals.get(txn.currency) || dec('0'), txn.amount));
      return totals;
    };
    const firstById = (rows, kind) => {
      const first = new Map();
      for (const txn of rows) {
        const original = first.get(txn.id);
        if (!original) { first.set(txn.id, txn); continue; }
        const identical = equal(txn.amount, original.amount) && txn.currency === original.currency;
        const comparison = identical
          ? `identical to the first: ${show(txn.amount)} ${txn.currency}`
          : `differs from the first: ${show(txn.amount)} ${txn.currency} vs ${show(original.amount)} ${original.currency}`;
        findings.push({ kind, id: txn.id, detail: `id repeats on row ${txn.row} (first seen on row ${original.row}), ${comparison}` });
      }
      return first;
    };

    const providerFirst = firstById(provider, 'duplicate_in_provider');
    const ledgerFirst = firstById(ledger, 'duplicate_in_ledger');
    let matched = 0;

    for (const [id, p] of providerFirst) {
      const l = ledgerFirst.get(id);
      if (!l) {
        findings.push({ kind: 'missing_in_ledger', id, detail: `provider paid ${show(p.amount)} ${p.currency} (provider row ${p.row}) but the ledger has no such transaction` });
      } else if (p.currency !== l.currency) {
        findings.push({ kind: 'currency_mismatch', id, detail: `provider says ${show(p.amount)} ${p.currency}, ledger says ${show(l.amount)} ${l.currency}` });
      } else if (!equal(p.amount, l.amount)) {
        findings.push({ kind: 'amount_mismatch', id, detail: `provider ${show(p.amount)} vs ledger ${show(l.amount)} (diff ${show(subtract(p.amount, l.amount))} ${p.currency})` });
      } else {
        matched += 1;
      }
    }
    for (const [id, l] of ledgerFirst) {
      if (!providerFirst.has(id)) {
        findings.push({ kind: 'missing_in_provider', id, detail: `ledger recorded ${show(l.amount)} ${l.currency} (ledger row ${l.row}) but it is absent from the payout` });
      }
    }

    // Totals per currency, never added across currencies.
    const providerTotals = totalsFor(provider);
    const ledgerTotals = totalsFor(ledger);
    const totals = [...new Set([...providerTotals.keys(), ...ledgerTotals.keys()])].sort().map((currency) => {
      const p = providerTotals.get(currency);
      const l = ledgerTotals.get(currency);
      const providerTotal = p || subtract(l, l);
      const ledgerTotal = l || subtract(p, p);
      return { currency, provider: providerTotal, ledger: ledgerTotal, difference: subtract(providerTotal, ledgerTotal) };
    });
    return { matched, findings, totals };
  }

  // The same text report the command-line tool prints.
  function renderReport(result) {
    const lines = [`matched:        ${result.matched}`];
    if (result.totals.length === 0) {
      lines.push('provider total: 0', 'ledger total:   0', 'difference:     0');
    } else if (result.totals.length === 1) {
      const [only] = result.totals;
      lines.push(
        `provider total: ${show(only.provider)} ${only.currency}`,
        `ledger total:   ${show(only.ledger)} ${only.currency}`,
        `difference:     ${show(only.difference)} ${only.currency}`
      );
    } else {
      const table = [['totals', 'provider', 'ledger', 'difference']].concat(
        result.totals.map((t) => [`  ${t.currency}`, show(t.provider), show(t.ledger), show(t.difference)])
      );
      const widths = [0, 1, 2, 3].map((column) => Math.max(...table.map((row) => row[column].length)));
      lines.push('');
      for (const [label, provider, ledger, difference] of table) {
        lines.push(`${label.padEnd(widths[0])}  ${provider.padStart(widths[1])}  ${ledger.padStart(widths[2])}  ${difference.padStart(widths[3])}`);
      }
    }
    lines.push('');
    if (result.findings.length === 0) {
      lines.push('✔ books agree: no discrepancies');
    } else {
      const count = result.findings.length;
      lines.push(`✘ ${count} ${count === 1 ? 'discrepancy' : 'discrepancies'}`);
      const byKind = new Map();
      for (const finding of result.findings) byKind.set(finding.kind, (byKind.get(finding.kind) || 0) + 1);
      for (const kind of [...byKind.keys()].sort()) lines.push(`  ${String(byKind.get(kind)).padStart(4)}  ${kind}`);
      lines.push('');
      for (const finding of result.findings) lines.push(`  [${finding.kind}] ${finding.id}: ${finding.detail}`);
    }
    return lines.join('\n');
  }

  // Whole run, as the command would behave: report text plus exit code.
  function runReconciler(providerText, ledgerText) {
    try {
      const provider = loadCsv(providerText, { idColumn: 'txn_id', label: 'payout.csv' });
      const ledger = loadCsv(ledgerText, { idColumn: 'provider_txn_id', label: 'ledger.csv' });
      const result = reconcile(provider, ledger);
      return { output: renderReport(result), exitCode: result.findings.length === 0 ? 0 : 1 };
    } catch (error) {
      if (!(error instanceof LoadError)) throw error;
      return { output: `error: ${error.message}`, exitCode: 2 };
    }
  }

  /* ===================================================================== *
   * rack-idempotency-key: claim, record, replay                            *
   * ===================================================================== */

  // A payments endpoint behind the middleware's rules. `work` stands in for
  // the time the application needs (it returns a promise), so a second
  // request can arrive while the first is still running.
  function createPaymentsApi({ work }) {
    const store = new Map(); // key -> { state, fingerprint, response }
    let appRuns = 0;
    let charges = 0;

    async function application(body, { providerDown }) {
      appRuns += 1;
      await work();
      if (providerDown) return { status: 503, headers: {}, body: { error: 'payment provider unavailable' } };
      charges += 1;
      return { status: 201, headers: {}, body: { charge: `ch_${charges}`, amount: JSON.parse(body).amount } };
    }

    async function post({ key, body, providerDown = false }) {
      // No header: the middleware steps aside and the request simply runs.
      if (!key) return { ...(await application(body, { providerDown })), outcome: 'unprotected' };

      const fingerprint = `POST\n/payments\n${body}`;
      const record = store.get(key);
      if (record && record.state === 'in_flight') {
        return { status: 409, headers: { 'retry-after': '1' }, body: { error: 'A request with this Idempotency-Key is still being processed.' }, outcome: 'in_flight' };
      }
      if (record && record.fingerprint !== fingerprint) {
        return { status: 422, headers: {}, body: { error: 'This Idempotency-Key was already used with a different request payload.' }, outcome: 'mismatch' };
      }
      if (record) {
        return { ...record.response, headers: { ...record.response.headers, 'idempotency-replayed': 'true' }, outcome: 'replayed' };
      }

      store.set(key, { state: 'in_flight', fingerprint });
      const response = await application(body, { providerDown });
      if (response.status >= 500) {
        store.delete(key); // not recorded: the retry must reach the application
        return { ...response, outcome: 'not_recorded' };
      }
      store.set(key, { state: 'done', fingerprint, response });
      return { ...response, outcome: 'executed' };
    }

    return { post, stats: () => ({ appRuns, charges }) };
  }

  /* ===================================================================== *
   * transactional-outbox: ordered, at-least-once, crash-safe               *
   * ===================================================================== */

  // Small seeded generator, so a run can be replayed exactly.
  function seededRandom(seed) {
    let state = seed >>> 0;
    return () => {
      state = (state + 0x6D2B79F5) >>> 0;
      let t = state;
      t = Math.imul(t ^ (t >>> 15), t | 1);
      t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  const STEPS = ['placed', 'paid', 'shipped'];

  // Time is a counter the caller advances, never a clock: the same seed and
  // the same button presses always give the same run.
  class OutboxSim {
    constructor({ seed = 1, orders = 3, failureRate = 0, lease = 4, backoffBase = 2, backoffCap = 8 } = {}) {
      this.seed = seed;
      this.random = seededRandom(seed);
      this.failureRate = failureRate;
      this.lease = lease;
      this.backoffBase = backoffBase;
      this.backoffCap = backoffCap;
      this.now = 0;
      this.events = [];
      // interleaved, the way real traffic arrives
      for (const step of STEPS) {
        for (let order = 1; order <= orders; order += 1) {
          this.events.push({
            id: this.events.length + 1, aggregate: `order-${order}`, seq: STEPS.indexOf(step), step,
            status: 'pending', attempts: 0, nextAttemptAt: null, claimedBy: null, leaseExpiresAt: null,
          });
        }
      }
      this.aggregates = [...new Set(this.events.map((event) => event.aggregate))];
      this.relays = [{ name: 'relay-a', downUntil: 0, cursor: 0 }, { name: 'relay-b', downUntil: 0, cursor: 0 }];
      this.consumer = []; // what the broker's consumer saw, in order
      this.log = [];
      this.killNext = false;
    }

    get done() { return this.events.every((event) => event.status === 'delivered'); }

    // The head of an aggregate is its oldest undelivered event. Only a head
    // can be claimed, and only when it is ready.
    head(aggregate) {
      return this.events.find((event) => event.aggregate === aggregate && event.status !== 'delivered');
    }

    ready(event) {
      if (event.status === 'pending') return true;
      if (event.status === 'failed') return event.nextAttemptAt <= this.now;
      return event.status === 'processing' && event.leaseExpiresAt <= this.now; // its worker died
    }

    // Aggregates are visited round-robin from where this relay last stopped.
    claim(relay) {
      for (let offset = 0; offset < this.aggregates.length; offset += 1) {
        const index = (relay.cursor + offset) % this.aggregates.length;
        const event = this.head(this.aggregates[index]);
        if (!event || !this.ready(event)) continue;
        relay.cursor = (index + 1) % this.aggregates.length;
        if (event.status === 'processing') {
          event.attempts += 1; // the abandoned attempt is counted
          this.note(relay, event, 'took over an expired lease');
        }
        event.status = 'processing';
        event.claimedBy = relay.name;
        event.leaseExpiresAt = this.now + this.lease;
        return event;
      }
      return null;
    }

    publish(event) {
      const duplicate = this.consumer.some((seen) => seen.id === event.id);
      this.consumer.push({ id: event.id, aggregate: event.aggregate, step: event.step, seq: event.seq, duplicate });
    }

    note(relay, event, text) {
      this.log.push({ at: this.now, relay: relay.name, event: `${event.aggregate} ${event.step}`, text });
    }

    // One unit of time: every live relay claims at most one head and tries
    // to publish it.
    tick() {
      if (this.done) return;
      this.now += 1;
      for (const relay of this.relays) {
        if (relay.downUntil > this.now) continue;
        const event = this.claim(relay);
        if (!event) continue;

        if (this.killNext) {
          // The broker accepted the message, then the relay died before it
          // could record the delivery. Only the lease can recover this.
          this.killNext = false;
          this.publish(event);
          relay.downUntil = this.now + this.lease + 2;
          this.note(relay, event, 'published, then crashed before recording it');
          continue;
        }

        if (this.random() < this.failureRate) {
          event.attempts += 1;
          const ceiling = Math.min(this.backoffCap, this.backoffBase * 2 ** (event.attempts - 1));
          const delay = Math.max(1, Math.round(this.random() * ceiling)); // full jitter
          event.status = 'failed';
          event.nextAttemptAt = this.now + delay;
          event.claimedBy = null;
          event.leaseExpiresAt = null;
          this.note(relay, event, `broker refused it, retry in ${delay}`);
          continue;
        }

        this.publish(event);
        event.status = 'delivered';
        event.claimedBy = null;
        event.leaseExpiresAt = null;
        this.note(relay, event, 'delivered');
      }
    }

    // What the suite checks after every chaos run.
    invariants() {
      const inOrder = this.aggregates.every((aggregate) => {
        const firstSeen = [...new Set(this.consumer.filter((seen) => seen.aggregate === aggregate).map((seen) => seen.seq))];
        return firstSeen.every((seq, position) => seq === position);
      });
      const seenIds = new Set(this.consumer.map((seen) => seen.id));
      return {
        inOrder,
        delivered: this.events.filter((event) => event.status === 'delivered').length,
        total: this.events.length,
        lost: this.done ? this.events.filter((event) => !seenIds.has(event.id)).length : 0,
        duplicates: this.consumer.filter((seen) => seen.duplicate).length,
      };
    }
  }

  /* ===================================================================== *
   * page wiring (browser only)                                             *
   * ===================================================================== */

  const DEFAULT_PAYOUT = [
    'txn_id,amount,currency',
    'tx_1001,499.00,NOK', 'tx_1002,129.50,NOK', 'tx_1003,899.00,NOK', 'tx_1004,58.00,NOK',
    'tx_1004,58.00,NOK', 'tx_1005,240.00,SEK', 'tx_1007,315.25,NOK',
  ].join('\n');
  const DEFAULT_LEDGER = [
    'provider_txn_id,amount,currency',
    'tx_1001,499.00,NOK', 'tx_1002,129.50,NOK', 'tx_1003,890.00,NOK', 'tx_1004,58.00,NOK',
    'tx_1005,240.00,NOK', 'tx_1006,75.00,NOK',
  ].join('\n');

  function mount(document) {
    const rootEl = document.getElementById('try-it');
    if (!rootEl) return;
    const $ = (selector) => rootEl.querySelector(selector);
    const el = (tag, className, text) => {
      const node = document.createElement(tag);
      if (className) node.className = className;
      if (text !== undefined) node.textContent = text;
      return node;
    };

    // ---- tabs ----
    const tabs = [...rootEl.querySelectorAll('[role="tab"]')];
    const select = (tab, focus) => {
      for (const other of tabs) {
        const active = other === tab;
        other.setAttribute('aria-selected', String(active));
        other.tabIndex = active ? 0 : -1;
        document.getElementById(other.getAttribute('aria-controls')).hidden = !active;
      }
      if (focus) tab.focus();
    };
    tabs.forEach((tab, index) => {
      tab.addEventListener('click', () => select(tab, false));
      tab.addEventListener('keydown', (event) => {
        const move = { ArrowRight: 1, ArrowLeft: -1 }[event.key];
        if (move) { event.preventDefault(); select(tabs[(index + move + tabs.length) % tabs.length], true); }
        if (event.key === 'Home') { event.preventDefault(); select(tabs[0], true); }
        if (event.key === 'End') { event.preventDefault(); select(tabs[tabs.length - 1], true); }
      });
    });

    // ---- idempotency ----
    {
      const wait = () => new Promise((resolve) => { setTimeout(resolve, 900); });
      const newKey = () => (crypto.randomUUID ? crypto.randomUUID() : `key-${Date.now()}`);
      let api = createPaymentsApi({ work: wait });
      let requests = 0;
      const keyEl = $('#idem-key');
      const amountEl = $('#idem-amount');
      const logEl = $('#idem-log');
      const chargesEl = $('#idem-charges');
      keyEl.textContent = newKey();

      const describe = (response) => ({
        executed: `${response.status} Created. The application ran and charged the card (${response.body.charge}).`,
        replayed: `${response.status} Created, replayed. Same response as before; the application did not run.`,
        in_flight: '409 Conflict. The original request is still running; retry shortly.',
        mismatch: '422. This key was already used with a different request.',
        not_recorded: '503. Not recorded, so a retry will reach the application again.',
        unprotected: response.status === 201
          ? `${response.status} Created. No key was sent, so the application ran and charged the card (${response.body.charge}).`
          : '503. The payment provider is down.',
      }[response.outcome]);

      const send = async () => {
        requests += 1;
        const withKey = $('#idem-use-key').checked;
        const body = JSON.stringify({ amount: Number(amountEl.value) || 0 });
        const item = el('li', 'pending');
        item.append(el('span', 'req', `#${requests} POST /payments ${body}${withKey ? '' : ' (no key)'}`), el('span', 'res', 'waiting for the server'));
        logEl.prepend(item);
        const response = await api.post({ key: withKey ? keyEl.textContent : null, body, providerDown: $('#idem-down').checked });
        item.className = `s${String(response.status)[0]} ${response.outcome}`;
        item.lastChild.textContent = describe(response);
        const { charges } = api.stats();
        chargesEl.textContent = `${charges} ${charges === 1 ? 'time' : 'times'}`;
        chargesEl.classList.toggle('bad', charges > 1);
      };

      $('#idem-send').addEventListener('click', send);
      $('#idem-double').addEventListener('click', () => { send(); send(); });
      $('#idem-reset').addEventListener('click', () => {
        api = createPaymentsApi({ work: wait });
        requests = 0;
        keyEl.textContent = newKey();
        logEl.replaceChildren();
        chargesEl.textContent = '0 times';
        chargesEl.classList.remove('bad');
      });
    }

    // ---- reconciler ----
    {
      const payoutEl = $('#rec-payout');
      const ledgerEl = $('#rec-ledger');
      const outputEl = $('#rec-output');
      const exitEl = $('#rec-exit');
      const run = () => {
        const { output, exitCode } = runReconciler(payoutEl.value, ledgerEl.value);
        outputEl.textContent = output;
        exitEl.textContent = `exit code ${exitCode}`;
        exitEl.className = `exit e${exitCode}`;
      };
      const reset = () => { payoutEl.value = DEFAULT_PAYOUT; ledgerEl.value = DEFAULT_LEDGER; run(); };
      $('#rec-run').addEventListener('click', run);
      $('#rec-reset').addEventListener('click', reset);
      reset();
    }

    // ---- outbox ----
    {
      const lanesEl = $('#box-lanes');
      const consumerEl = $('#box-consumer');
      const statusEl = $('#box-status');
      const logEl = $('#box-log');
      const runEl = $('#box-run');
      const flakyEl = $('#box-flaky');
      let seed = 1337;
      let sim;
      let timer = null;

      const label = (event) => {
        if (event.status === 'failed') return `retry at ${event.nextAttemptAt}`;
        if (event.status === 'processing') return `in flight, lease to ${event.leaseExpiresAt}`;
        return event.status;
      };

      const draw = () => {
        lanesEl.replaceChildren(...sim.aggregates.map((aggregate) => {
          const lane = el('div', 'lane');
          lane.append(el('span', 'lane-name', aggregate));
          for (const event of sim.events.filter((candidate) => candidate.aggregate === aggregate)) {
            const chip = el('span', `ev ${event.status}`);
            chip.append(el('b', '', event.step), el('small', '', label(event)));
            lane.append(chip);
          }
          return lane;
        }));
        consumerEl.replaceChildren(...sim.consumer.map((seen) => {
          const item = el('li', seen.duplicate ? 'dup' : '', `${seen.aggregate} ${seen.step}`);
          if (seen.duplicate) item.append(el('small', '', 'duplicate'));
          return item;
        }));
        const last = sim.log[sim.log.length - 1];
        logEl.textContent = last ? `t=${last.at}  ${last.relay}: ${last.event}, ${last.text}` : 'Nothing has happened yet.';
        const check = sim.invariants();
        statusEl.replaceChildren(
          el('span', '', `time ${sim.now}`),
          el('span', '', `delivered ${check.delivered} of ${check.total}`),
          el('span', check.inOrder ? 'good' : 'bad', check.inOrder ? 'order kept' : 'ORDER BROKEN'),
          el('span', '', `duplicates ${check.duplicates}`),
          el('span', '', `seed ${sim.seed}`)
        );
        if (sim.done) stop();
      };

      const stop = () => { clearInterval(timer); timer = null; runEl.textContent = sim && sim.done ? 'Done' : 'Run'; runEl.disabled = Boolean(sim && sim.done); };
      const step = () => { sim.failureRate = flakyEl.checked ? 0.4 : 0; sim.tick(); draw(); };
      const reset = (nextSeed) => {
        seed = nextSeed;
        sim = new OutboxSim({ seed, failureRate: flakyEl.checked ? 0.4 : 0 });
        stop();
        draw();
      };

      $('#box-step').addEventListener('click', () => { if (!sim.done) step(); });
      runEl.addEventListener('click', () => {
        if (timer) { stop(); return; }
        runEl.textContent = 'Pause';
        timer = setInterval(step, 550);
      });
      $('#box-kill').addEventListener('click', () => { sim.killNext = true; logEl.textContent = 'The next relay to publish will crash before it records the delivery.'; });
      $('#box-reset').addEventListener('click', () => reset(seed + 1));
      reset(seed);
    }
  }

  return { dec, show, add, subtract, loadCsv, reconcile, renderReport, runReconciler, LoadError, createPaymentsApi, seededRandom, OutboxSim, mount, DEFAULT_PAYOUT, DEFAULT_LEDGER };
});
