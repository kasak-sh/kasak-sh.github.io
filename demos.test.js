// Tests for the demo models in demos.js. Run with:  node --test
const test = require('node:test');
const assert = require('node:assert/strict');
const { runReconciler, loadCsv, reconcile, dec, show, add, createPaymentsApi, OutboxSim, seededRandom, DEFAULT_PAYOUT, DEFAULT_LEDGER } = require('./demos.js');

// ---------------------------------------------------------------- reconciler

// The text the real `payout-reconciler` 0.2.0 prints for these two files.
const REAL_CLI_OUTPUT = `matched:        3

totals  provider   ledger  difference
  NOK    1958.75  1891.50       67.25
  SEK     240.00     0.00      240.00

✘ 5 discrepancies
     1  amount_mismatch
     1  currency_mismatch
     1  duplicate_in_provider
     1  missing_in_ledger
     1  missing_in_provider

  [duplicate_in_provider] tx_1004: id repeats on row 6 (first seen on row 5), identical to the first: 58.00 NOK
  [amount_mismatch] tx_1003: provider 899.00 vs ledger 890.00 (diff 9.00 NOK)
  [currency_mismatch] tx_1005: provider says 240.00 SEK, ledger says 240.00 NOK
  [missing_in_ledger] tx_1007: provider paid 315.25 NOK (provider row 8) but the ledger has no such transaction
  [missing_in_provider] tx_1006: ledger recorded 75.00 NOK (ledger row 7) but it is absent from the payout`;

test('default files give exactly the real tool\'s report and exit code', () => {
  assert.deepEqual(runReconciler(DEFAULT_PAYOUT, DEFAULT_LEDGER), { output: REAL_CLI_OUTPUT, exitCode: 1 });
});

test('clean books: exit 0, single-currency totals, scale kept like Decimal', () => {
  const { output, exitCode } = runReconciler('txn_id,amount\na,10.00\nb,0.10\n', 'provider_txn_id,amount\na,10.00\nb,0.1\n');
  assert.equal(exitCode, 0);
  assert.equal(output, [
    'matched:        2',
    'provider total: 10.10 NOK',
    'ledger total:   10.10 NOK',
    'difference:     0.00 NOK',
    '',
    '✔ books agree: no discrepancies',
  ].join('\n'));
});

test('amounts are exact: 0.1 + 0.2 is 0.3, and large values keep every digit', () => {
  assert.equal(show(add(dec('0.1'), dec('0.2'))), '0.3');
  assert.equal(show(add(dec('9007199254740993.01'), dec('0.02'))), '9007199254740993.03');
  const { exitCode } = runReconciler('txn_id,amount\na,0.1\nb,0.2\n', 'provider_txn_id,amount\na,0.10\nb,0.200\n');
  assert.equal(exitCode, 0);
});

test('one cent off is a mismatch with the exact difference', () => {
  const { output, exitCode } = runReconciler('txn_id,amount\na,100.00\n', 'provider_txn_id,amount\na,99.99\n');
  assert.equal(exitCode, 1);
  assert.match(output, /\[amount_mismatch\] a: provider 100\.00 vs ledger 99\.99 \(diff 0\.01 NOK\)/);
  assert.match(output, /✘ 1 discrepancy\n/);
});

test('a difference beyond floating-point precision is still a mismatch', () => {
  // these two are the same number once converted to a float
  const { output, exitCode } = runReconciler('txn_id,amount\na,9007199254740993.00\n', 'provider_txn_id,amount\na,9007199254740992.00\n');
  assert.equal(exitCode, 1);
  assert.match(output, /\(diff 1\.00 NOK\)/);
});

test('a duplicate that differs from the first says so', () => {
  const { output } = runReconciler('txn_id,amount\na,10\na,12\n', 'provider_txn_id,amount\na,10\n');
  assert.match(output, /differs from the first: 12 NOK vs 10 NOK/);
});

test('unusable input is exit 2 with the line, never a guess', () => {
  const ledger = 'provider_txn_id,amount\na,10\n';
  const cases = {
    'txn_id,amount\na,1,250.00\n': /payout\.csv: line 2: expected 2 fields, found 3 \(an unquoted delimiter inside a value\?\)/,
    'txn_id,amount\na,NaN\n': /line 2: unparseable amount 'NaN'/,
    'txn_id,amount\n\na,1e3\n': /line 3: unparseable amount '1e3'/,
    'txn_id,amount\na,\n': /line 2: unparseable amount ''/,
    'txn_id,amount\n,5\n': /line 2: empty transaction id/,
    'txn_id,amount,currency\na,5,\n': /line 2: empty currency/,
    'id,total\na,5\n': /missing column\(s\) txn_id, amount; file has id, total/,
    'txn_id,amount,amount\na,5,5\n': /header repeats column\(s\) amount/,
    '': /file is empty/,
    'txn_id,amount\n"a",5\n': /quoted fields are not supported/,
  };
  for (const [payout, expected] of Object.entries(cases)) {
    const { output, exitCode } = runReconciler(payout, ledger);
    assert.equal(exitCode, 2, payout);
    assert.match(output, expected);
    assert.ok(output.startsWith('error: '));
  }
});

test('totals are never added across currencies; a one-sided currency is zero on the other', () => {
  const result = reconcile(
    loadCsv('txn_id,amount,currency\na,100.00,NOK\nb,100.00,SEK\n', { idColumn: 'txn_id', label: 'p' }),
    loadCsv('provider_txn_id,amount,currency\na,100.00,nok\n', { idColumn: 'provider_txn_id', label: 'l' })
  );
  assert.deepEqual(result.totals.map((t) => [t.currency, show(t.provider), show(t.ledger), show(t.difference)]),
    [['NOK', '100.00', '100.00', '0.00'], ['SEK', '100.00', '0.00', '100.00']]);
});

// --------------------------------------------------------------- idempotency

// `work` resolves only when the test says so, to hold a request in flight.
function controlledApi() {
  const pending = [];
  const api = createPaymentsApi({ work: () => new Promise((resolve) => { pending.push(resolve); }) });
  const finish = async () => { pending.shift()(); await new Promise((resolve) => { setImmediate(resolve); }); };
  return { api, finish, pending };
}
const BODY = '{"amount":100}';

test('first request runs, the retry is replayed without running the application', async () => {
  const { api, finish } = controlledApi();
  const first = api.post({ key: 'k1', body: BODY });
  await finish();
  assert.deepEqual([(await first).status, (await first).outcome], [201, 'executed']);

  const retry = await api.post({ key: 'k1', body: BODY });
  assert.equal(retry.outcome, 'replayed');
  assert.equal(retry.headers['idempotency-replayed'], 'true');
  assert.deepEqual(retry.body, (await first).body);
  assert.deepEqual(api.stats(), { appRuns: 1, charges: 1 });
});

test('a duplicate while the original is running gets 409, then the replay', async () => {
  const { api, finish } = controlledApi();
  const first = api.post({ key: 'k1', body: BODY });
  const duplicate = await api.post({ key: 'k1', body: BODY });
  assert.deepEqual([duplicate.status, duplicate.headers['retry-after']], [409, '1']);

  await finish();
  await first;
  assert.equal((await api.post({ key: 'k1', body: BODY })).outcome, 'replayed');
  assert.equal(api.stats().charges, 1);
});

test('the same key with a different request is rejected', async () => {
  const { api, finish } = controlledApi();
  const first = api.post({ key: 'k1', body: BODY });
  await finish();
  await first;
  const other = await api.post({ key: 'k1', body: '{"amount":999}' });
  assert.deepEqual([other.status, other.outcome], [422, 'mismatch']);
  assert.equal(api.stats().charges, 1);
});

test('a 5xx is not recorded: the retry reaches the application', async () => {
  const { api, finish } = controlledApi();
  const failed = api.post({ key: 'k1', body: BODY, providerDown: true });
  await finish();
  assert.deepEqual([(await failed).status, (await failed).outcome], [503, 'not_recorded']);

  const retry = api.post({ key: 'k1', body: BODY });
  await finish();
  assert.equal((await retry).outcome, 'executed');
  assert.deepEqual(api.stats(), { appRuns: 2, charges: 1 });
});

test('without a key every retry charges again', async () => {
  const { api, finish } = controlledApi();
  const one = api.post({ key: null, body: BODY });
  const two = api.post({ key: null, body: BODY });
  await finish();
  await finish();
  assert.deepEqual([(await one).outcome, (await two).outcome], ['unprotected', 'unprotected']);
  assert.equal(api.stats().charges, 2);
});

test('distinct keys are independent', async () => {
  const { api, finish } = controlledApi();
  const a = api.post({ key: 'a', body: BODY });
  const b = api.post({ key: 'b', body: BODY });
  await finish();
  await finish();
  assert.deepEqual([(await a).outcome, (await b).outcome], ['executed', 'executed']);
});

// -------------------------------------------------------------------- outbox

function runToEnd(sim, { kills = () => false, limit = 5000 } = {}) {
  let ticks = 0;
  while (!sim.done) {
    ticks += 1;
    assert.ok(ticks <= limit, `seed ${sim.seed}: not drained after ${limit} ticks`);
    if (kills()) sim.killNext = true;
    sim.tick();
  }
  return sim.invariants();
}

test('a healthy run delivers every event once, each order in sequence', () => {
  const sim = new OutboxSim({ seed: 1 });
  const check = runToEnd(sim);
  assert.deepEqual(check, { inOrder: true, delivered: 9, total: 9, lost: 0, duplicates: 0 });
  assert.equal(sim.consumer.length, 9);
  for (const order of sim.aggregates) {
    assert.deepEqual(sim.consumer.filter((seen) => seen.aggregate === order).map((seen) => seen.step), ['placed', 'paid', 'shipped']);
  }
});

test('one head per order at a time: a later step never starts before the earlier one is delivered', () => {
  const sim = new OutboxSim({ seed: 3, failureRate: 0.5 });
  while (!sim.done) {
    sim.tick();
    for (const order of sim.aggregates) {
      const mine = sim.events.filter((event) => event.aggregate === order);
      const touched = mine.filter((event) => event.status !== 'pending');
      // everything before the last touched event must already be delivered
      touched.slice(0, -1).forEach((event) => assert.equal(event.status, 'delivered'));
    }
  }
});

test('chaos: failures and crashes across many seeds never lose or reorder', () => {
  for (const failureRate of [0, 0.4, 0.7]) {
    for (let seed = 1; seed <= 400; seed += 1) {
      const sim = new OutboxSim({ seed, failureRate });
      const dice = seededRandom(seed * 7919);
      let killed = 0;
      const check = runToEnd(sim, { kills: () => { const kill = dice() < 0.15; if (kill) killed += 1; return kill; } });
      assert.equal(check.inOrder, true, `seed ${seed} rate ${failureRate}: reordered`);
      assert.equal(check.lost, 0, `seed ${seed} rate ${failureRate}: lost an event`);
      assert.equal(check.delivered, check.total);
      assert.ok(check.duplicates <= killed, `seed ${seed}: more duplicates (${check.duplicates}) than crashes (${killed})`);
    }
  }
});

test('a crash after publishing causes exactly one redelivery, recovered through the lease', () => {
  const sim = new OutboxSim({ seed: 5 });
  sim.killNext = true;
  sim.tick();
  const stuck = sim.events.find((event) => event.status === 'processing');
  assert.ok(stuck, 'the crashed relay leaves its event in flight');
  assert.equal(sim.consumer.filter((seen) => seen.id === stuck.id).length, 1);

  const check = runToEnd(sim);
  assert.deepEqual([check.duplicates, check.inOrder, check.lost], [1, true, 0]);
  assert.equal(stuck.attempts, 1, 'the abandoned attempt is counted');
  assert.equal(sim.consumer.filter((seen) => seen.id === stuck.id).length, 2);
});

test('the same seed replays the same run', () => {
  const run = () => { const sim = new OutboxSim({ seed: 42, failureRate: 0.4 }); runToEnd(sim); return JSON.stringify([sim.log, sim.consumer]); };
  assert.equal(run(), run());
  const other = new OutboxSim({ seed: 43, failureRate: 0.4 });
  runToEnd(other);
  assert.notEqual(run(), JSON.stringify([other.log, other.consumer]));
});
