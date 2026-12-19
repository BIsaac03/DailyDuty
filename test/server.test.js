'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { createDailyTask, createServer, seededRandom, FIRST_PICKS } = require('../server');
const { tasks } = require('../tasks.json');

const FRIDAY = Date.parse('2026-12-18T12:00:00-06:00');
const SWITCH = Date.parse('2026-12-19T03:00:00-06:00');
const DAY_MS = 86400000;

function setUp(t, list = tasks) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'one-small-thing-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const files = {
    tasksFile: path.join(dir, 'tasks.json'),
    historyFile: path.join(dir, 'data', 'history.json'),
  };
  const setTasks = (next) => fs.writeFileSync(files.tasksFile, JSON.stringify({ tasks: next }));
  setTasks(list);
  return {
    dir,
    ...files,
    setTasks,
    start: (random) => createDailyTask({ ...files, random }),
    startSeeded: () => createDailyTask({ ...files, randomFor: seededRandom, firstPicks: FIRST_PICKS }),
    wipe: () => fs.rmSync(files.historyFile, { force: true }),
    saved: () => JSON.parse(fs.readFileSync(files.historyFile, 'utf8')),
  };
}

async function listen(t, options) {
  const server = createServer(options);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    server.closeAllConnections();
    return new Promise((resolve) => server.close(resolve));
  });
  return `http://127.0.0.1:${server.address().port}`;
}

test('a restart keeps the saved pick, whatever the random numbers', (t) => {
  const site = setUp(t);
  const first = site.start(() => 0)(FRIDAY);
  assert.deepEqual(site.start(() => 0.99)(FRIDAY), first);
  assert.equal(site.saved().history.length, 1);
});

test('the task changes at 3:00 AM Central, not before', (t) => {
  const site = setUp(t);
  const taskAt = site.start();
  const friday = taskAt(FRIDAY);
  assert.equal(friday.nextSwitch, SWITCH);
  assert.deepEqual(taskAt(SWITCH - 1).task, friday.task);
  assert.equal(site.saved().history.length, 1);

  const saturday = taskAt(SWITCH);
  assert.equal(saturday.day, '2026-12-19');
  assert.notEqual(saturday.task.id, friday.task.id);
  assert.equal(site.saved().history.length, 2);
});

test('days the server was off are filled in', (t) => {
  const site = setUp(t);
  site.start()(FRIDAY);
  site.start()(FRIDAY + 10 * DAY_MS);
  const { history } = site.saved();
  assert.equal(history.length, 11);
  assert.equal(history.at(-1).day, '2026-12-28');
});

test('a wiped history is rebuilt with the same picks', (t) => {
  const steady = setUp(t);
  const wiped = setUp(t);
  const taskAt = steady.startSeeded();
  for (let i = 0; i < 100; i++) {
    const now = FRIDAY + i * DAY_MS;
    const expected = taskAt(now);
    wiped.wipe();
    assert.deepEqual(wiped.startSeeded()(now), expected, expected.day);
  }
  assert.deepEqual(wiped.saved(), steady.saved());
});

test('catching up from a saved history gives the same picks', (t) => {
  const daily = setUp(t);
  const late = setUp(t);
  const taskAt = daily.startSeeded();
  for (let i = 0; i <= 30; i++) taskAt(FRIDAY + i * DAY_MS);
  late.startSeeded()(FRIDAY + 10 * DAY_MS);
  late.startSeeded()(FRIDAY + 30 * DAY_MS);
  assert.deepEqual(late.saved(), daily.saved());
});

test('a new history starts from the first pick', (t) => {
  const [first] = FIRST_PICKS;
  const site = setUp(t, [{ id: first.id, title: 'First', minutes: 5, type: first.type }]);
  assert.equal(site.startSeeded()(FRIDAY).task.id, first.id);
  assert.deepEqual(site.saved().history, FIRST_PICKS);
});

// A different sequence would rewrite every past pick on the live site.
test('each date keeps its random numbers', () => {
  const random = seededRandom('2026-12-19');
  assert.deepEqual([random(), random(), random()].map((x) => x * 2 ** 32), [1578976915, 2733294379, 1537341912]);
});

test('editing today’s task waits until the next day', (t) => {
  const before = { id: 'only', title: 'Before', minutes: 5, type: 'Writing' };
  const site = setUp(t, [before]);
  const taskAt = site.start();
  taskAt(FRIDAY);
  site.setTasks([{ ...before, title: 'After' }]);
  assert.equal(taskAt(FRIDAY).task.title, 'Before');
  assert.equal(site.start()(FRIDAY).task.title, 'Before');
  assert.equal(taskAt(SWITCH).task.title, 'After');
});

test('deleting today’s task waits until the next day', (t) => {
  const site = setUp(t);
  const { task } = site.start()(FRIDAY);
  site.setTasks(tasks.filter(({ id }) => id !== task.id));
  assert.deepEqual(site.start()(FRIDAY).task, task);
  assert.notEqual(site.start()(SWITCH).task.id, task.id);
});

test('a clock that moves backward does not change the pick', (t) => {
  const site = setUp(t);
  const later = site.start()(SWITCH);
  assert.deepEqual(site.start()(FRIDAY).task, later.task);
  assert.equal(site.saved().history.length, 1);
});

test('internal fields are removed', (t) => {
  const site = setUp(t, [{
    id: 'only', title: 'Only', minutes: [5, 10], type: 'Writing', difficulty: 2, fit: 5, fitNote: 'Private',
  }]);
  assert.deepEqual(site.start()(FRIDAY).task, {
    id: 'only', title: 'Only', minutes: [5, 10], type: 'Writing', suggestions: [],
  });
});

test('suggestions keep their notes, credits and dark marks', (t) => {
  const suggestions = [{ title: 'A', url: 'https://example.com/', dark: true, note: 'Note', credit: 'Credit' }];
  const site = setUp(t, [{ id: 'only', title: 'Only', minutes: 5, type: 'Music', suggestions }]);
  assert.deepEqual(site.start()(FRIDAY).task.suggestions, suggestions);
});

for (const [name, contents] of [['empty', ''], ['cut short', '{"history":['], ['wrong shape', '{}']]) {
  test(`a damaged history (${name}) is reported, not overwritten`, (t) => {
    const site = setUp(t);
    fs.mkdirSync(path.dirname(site.historyFile));
    fs.writeFileSync(site.historyFile, contents);
    assert.throws(() => site.start()(FRIDAY), /history/);
    assert.equal(fs.readFileSync(site.historyFile, 'utf8'), contents);
  });
}

test('files saved with a byte order mark still load', (t) => {
  const site = setUp(t);
  fs.writeFileSync(site.tasksFile, `\uFEFF${JSON.stringify({ tasks })}`);
  const first = site.start()(FRIDAY);
  fs.writeFileSync(site.historyFile, `\uFEFF${JSON.stringify(site.saved())}`);
  assert.deepEqual(site.start()(FRIDAY), first);
});

test('a brief file lock is retried', (t) => {
  const site = setUp(t);
  const rename = fs.renameSync;
  let calls = 0;
  t.mock.method(fs, 'renameSync', (...args) => {
    if (++calls < 3) throw Object.assign(new Error('locked'), { code: 'EPERM' });
    return rename(...args);
  });
  site.start()(FRIDAY);
  assert.equal(calls, 3);
  assert.equal(site.saved().history.length, 1);
});

test('a pick that could not be saved is never served', (t) => {
  const site = setUp(t);
  const taskAt = site.start();
  const friday = taskAt(FRIDAY);
  const failing = t.mock.method(fs, 'renameSync', () => {
    throw Object.assign(new Error('disk full'), { code: 'ENOSPC' });
  });
  assert.throws(() => taskAt(SWITCH), /disk full/);
  assert.deepEqual(site.saved().task, friday.task);

  failing.mock.restore();
  assert.deepEqual(taskAt(SWITCH).task, site.saved().task);
  assert.equal(site.saved().history.length, 2);
});

test('simultaneous visitors get one task', async (t) => {
  const site = setUp(t);
  const base = await listen(t, { taskAt: site.start(), clock: () => FRIDAY });
  const bodies = await Promise.all(Array.from({ length: 50 }, async () => (await fetch(`${base}/api/today`)).text()));
  assert.equal(new Set(bodies).size, 1);
  assert.equal(site.saved().history.length, 1);
});

test('the API shows only today and ignores the query', async (t) => {
  const site = setUp(t);
  const base = await listen(t, { taskAt: site.start(), clock: () => FRIDAY });
  const response = await fetch(`${base}/api/today?day=2027-01-01`);
  assert.equal(response.headers.get('cache-control'), 'no-store');
  const body = await response.json();
  assert.deepEqual(Object.keys(body).sort(), ['day', 'nextSwitch', 'now', 'task']);
  assert.equal(body.day, '2026-12-18');
  assert.equal(body.now, FRIDAY);
});

test('only the page and the API can be requested', async (t) => {
  const site = setUp(t);
  const pageFile = path.join(site.dir, 'index.html');
  const base = await listen(t, { taskAt: site.start(), pageFile });
  assert.equal((await fetch(base)).status, 404);
  fs.writeFileSync(pageFile, '<h1>Page</h1>');
  assert.equal(await (await fetch(base)).text(), '<h1>Page</h1>');

  for (const route of ['/tasks.json', '/data/history.json', '/server.js', '/%2e%2e/tasks.json']) {
    assert.equal((await fetch(base + route)).status, 404, route);
  }
  assert.equal((await fetch(`${base}/api/today`, { method: 'POST' })).status, 405);
});

test('an error hides its details from visitors', async (t) => {
  t.mock.method(console, 'error', () => {});
  const taskAt = () => { throw new Error('private path'); };
  const base = await listen(t, { taskAt });
  const response = await fetch(`${base}/api/today`);
  assert.equal(response.status, 503);
  assert.doesNotMatch(await response.text(), /private path/);
});
