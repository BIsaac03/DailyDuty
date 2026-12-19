'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { addDays, isWeekend } = require('../lib/day');
const { picksThrough } = require('../lib/picker');
const { tasks } = require('../tasks.json');

// Written out here, so a mistake in the picker's own rules can't hide itself.
const LONG = ['new-country-dish', 'bake-scratch', 'black-and-white-movie', 'movie-1900s'];
const GREEN = 'shades-of-green';
const isWinter = (day) => ['12', '01', '02'].includes(day.slice(5, 7));

// Repeatable randomness, so a failure can be replayed.
function seeded(seed) {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function simulate(start, count, seed) {
  const random = seeded(seed);
  const first = picksThrough(tasks, [], start, random);
  return picksThrough(tasks, first, addDays(start, count - 1), random);
}

function assertRules(history) {
  history.forEach((pick, i) => {
    const where = `${pick.day} ${pick.id}`;
    if (LONG.includes(pick.id)) assert.ok(isWeekend(pick.day), `long task on a weekday: ${where}`);
    if (pick.id === GREEN) assert.ok(!isWinter(pick.day), `green in winter: ${where}`);
    if (i === 0) return;
    assert.equal(pick.day, addDays(history[i - 1].day, 1), `missing day: ${where}`);
    assert.notEqual(pick.type, history[i - 1].type, `same type twice: ${where}`);
  });

  const rounds = Map.groupBy(history, (pick) => pick.round);
  const finalRound = history.at(-1).round;
  for (const [round, picks] of rounds) {
    const ids = new Set(picks.map((pick) => pick.id));
    assert.equal(ids.size, picks.length, `repeat within round ${round}`);
    if (round === finalRound) continue;

    const missing = tasks.filter((task) => !ids.has(task.id)).map((task) => task.id);
    if (!missing.length) continue;
    assert.deepEqual(missing, [GREEN], `round ${round} ended early`);

    // Green may only be missed if it had no day it could run on.
    picks.forEach((pick) => {
      if (isWinter(pick.day)) return;
      const before = history[history.indexOf(pick) - 1];
      assert.equal(before?.type, 'Mindfulness', `green skipped though ${pick.day} was open`);
    });
  }
}

test('all rules hold over ten years', () => {
  assertRules(simulate('2026-12-16', 3653, 1));
});

test('all rules hold through a first round launched on any day of a leap year', () => {
  for (let i = 0; i < 366; i++) assertRules(simulate(addDays('2028-01-01', i), 70, i + 1));
});

test('every task runs', () => {
  const ids = new Set(simulate('2026-12-16', 366, 2).map((pick) => pick.id));
  assert.equal(ids.size, tasks.length);
});

test('a round starting November 30 uses its only chance for green', () => {
  // Many seeds, because luck alone finds green's only day about 99% of the time.
  for (let seed = 1; seed <= 1000; seed++) {
    assert.equal(picksThrough(tasks, [], '2026-11-30', seeded(seed))[0].id, GREEN);
  }
});

test('when green cannot follow another Mindfulness task, it is skipped', () => {
  const history = tasks.map((task, i) => ({ day: addDays('2026-11-29', i + 1 - tasks.length), id: task.id, type: task.type, round: 1 }));
  history[history.length - 1].type = 'Mindfulness';
  const next = picksThrough(tasks, history, '2026-11-30', seeded(3)).at(-1);
  assert.notEqual(next.type, 'Mindfulness');
  assert.equal(next.round, 2);
});

test('asking again, or with an earlier date, changes nothing', () => {
  const history = simulate('2026-12-16', 10, 4);
  assert.deepEqual(picksThrough(tasks, history, '2026-12-25'), history);
  assert.deepEqual(picksThrough(tasks, history, '2026-12-20'), history);
});

test('does not modify the history it is given', () => {
  const history = simulate('2026-12-16', 10, 5);
  const copy = structuredClone(history);
  picksThrough(tasks, history, '2026-12-30', seeded(5));
  assert.deepEqual(history, copy);
});

test('days without visitors are filled in and still follow the rules', () => {
  const random = seeded(6);
  let history = simulate('2026-12-16', 1, 6);
  for (const gap of [1, 5, 2, 40, 13, 1, 90]) {
    history = picksThrough(tasks, history, addDays(history.at(-1).day, gap), random);
  }
  assert.equal(history.length, 153);
  assertRules(history);
});

test('an added task joins the current round without changing past picks', () => {
  const history = simulate('2027-04-01', 20, 7);
  const added = { id: 'added', title: 'Added', minutes: 10, type: 'Writing' };
  const after = picksThrough([...tasks, added], history, '2027-06-06', seeded(7));
  assert.deepEqual(after.slice(0, 20), history);
  assert.ok(after.some((pick) => pick.id === 'added' && pick.round === 1));
});

test('a task added late in a round cannot break the weekend or type rules', () => {
  const types = [...new Set(tasks.map((task) => task.type))];
  for (let offset = 0; offset < 7; offset++) {
    const history = simulate(addDays('2027-03-08', offset), tasks.length, 20 + offset);
    for (let left = 1; left <= 6; left++) {
      const before = history.slice(0, -left);
      for (const type of types) {
        for (const minutes of [10, 75]) {
          const list = [...tasks, { id: 'added', title: 'Added', minutes, type }];
          const after = picksThrough(list, before, addDays(before.at(-1).day, 10), seeded(left));
          for (let i = before.length; i < after.length; i++) {
            const { day, id } = after[i];
            const where = `${day} ${id}, ${left} left, added ${type} ${minutes} min`;
            assert.notEqual(after[i].type, after[i - 1].type, `same type twice: ${where}`);
            if (LONG.includes(id) || (id === 'added' && minutes >= 60)) {
              assert.ok(isWeekend(day), `long task on a weekday: ${where}`);
            }
          }
        }
      }
    }
  }
});

test('a removed task stays in the history and is not picked again', () => {
  const history = simulate('2027-04-01', 20, 8);
  const removed = history.at(-1).id;
  const after = picksThrough(tasks.filter((task) => task.id !== removed), history, '2027-09-01', seeded(8));
  assert.deepEqual(after.slice(0, 20), history);
  assert.ok(!after.slice(20).some((pick) => pick.id === removed));
});

test('a list that cannot follow the rules still gets a task every day', () => {
  const lists = [
    [{ id: 'only', minutes: 5, type: 'Writing' }],
    [{ id: 'long', minutes: 90, type: 'Film' }],
    [{ id: GREEN, minutes: 10, type: 'Mindfulness' }],
  ];
  for (const list of lists) {
    assert.equal(picksThrough(list, picksThrough(list, [], '2026-12-16'), '2026-12-30').length, 15);
  }
});

test('an empty list is an error', () => {
  assert.throws(() => picksThrough([], [], '2026-12-16'), /empty/);
});
