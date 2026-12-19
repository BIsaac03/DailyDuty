'use strict';

// Order rules:
//   - No task repeats until every task has run (a "round").
//   - Never the same type two days in a row.
//   - Tasks that always take an hour or more land on weekends.
//   - Seasonal tasks skip the months below.
//
// Choosing at random each day could leave an impossible end to a round, such as only long tasks
// left on a Monday. So each pick first finds a valid order for the rest of the round, then takes
// the first task from it. Only that one pick is recorded, so edits to the task list apply the next day.

const { addDays, isWeekend } = require('./day');

const LONG_MINUTES = 60;
const ATTEMPTS = 300;
const SKIP_MONTHS = new Map([
  ['shades-of-green', [12, 1, 2]], // hard in winter
]);

const isLong = (task) => Math.min(...[task.minutes].flat()) >= LONG_MINUTES;
const inSeason = (task, day) => !SKIP_MONTHS.get(task.id)?.includes(Number(day.slice(5, 7)));
const canRun = (task, day, previousType) =>
  task.type !== previousType && inSeason(task, day) && (!isLong(task) || isWeekend(day));
const randomItem = (items, random) => items[Math.floor(random() * items.length)];

// One randomized try at ordering `tasks` from `start`. Returns null if it reaches a dead end.
function tryOrder(tasks, start, previousType, random) {
  const days = tasks.map((_, i) => addDays(start, i));
  const left = new Set(tasks);
  const order = [];
  let longLeft = tasks.filter(isLong).length;
  let weekendsLeft = days.filter(isWeekend).length;
  let previous = previousType;

  for (const [i, day] of days.entries()) {
    const open = [...left].filter((task) => canRun(task, day, previous));
    if (!open.length) return null;

    const lastChance = open.filter(
      (task) => SKIP_MONTHS.has(task.id) && !days.slice(i + 1).some((later) => inSeason(task, later)),
    );
    const long = open.filter(isLong);
    const short = open.filter((task) => !isLong(task));

    let pool = short.length ? short : long;
    // These odds spread long tasks evenly and become certain when weekend days run out.
    if (long.length && random() < longLeft / weekendsLeft) pool = long;
    if (lastChance.length) pool = lastChance;

    const task = randomItem(pool, random);
    order.push(task);
    left.delete(task);
    previous = task.type;
    if (isLong(task)) longLeft--;
    if (isWeekend(day)) weekendsLeft--;
  }
  return order;
}

function findFirst(tasks, day, previousType, random) {
  if (!tasks.length) return undefined;
  for (let i = 0; i < ATTEMPTS; i++) {
    const order = tryOrder(tasks, day, previousType, random);
    if (order) return order[0];
  }
  return undefined;
}

// Leaves out tasks that are out of season for all the days left in the round.
function reachable(pending, day) {
  const days = pending.map((_, i) => addDays(day, i));
  return pending.filter((task) => days.some((d) => inSeason(task, d)));
}

function pickNext(tasks, history, day, random) {
  const last = history.at(-1);
  let round = last?.round ?? 1;
  const used = new Set();
  for (const entry of history) if (entry.round === round) used.add(entry.id);

  let pending = tasks.filter((task) => !used.has(task.id));
  // The round is over when nothing left can run today: normally because every task has run, but also when
  // winter or an edit leaves only tasks that can't. Those wait for the next round rather than break a rule.
  if (!pending.some((task) => canRun(task, day, last?.type))) {
    round++;
    pending = tasks;
  }
  const required = reachable(pending, day);

  const task =
    findFirst(required, day, last?.type, random) ??
    // A seasonal task may have no possible day, such as a round that starts on November 30 after another of its type.
    findFirst(required.filter((t) => !SKIP_MONTHS.has(t.id)), day, last?.type, random) ??
    // An edit can leave no valid order for the rest of the round, so take any task that can run today.
    // If no task in the whole list can, bend the rules rather than show nothing.
    randomItem(
      [pending.filter((t) => canRun(t, day, last?.type)), pending].find((pool) => pool.length),
      random,
    );

  return { day, id: task.id, type: task.type, round };
}

// Returns the history extended through `day`, without changing past picks. Days with no visitors still
// get a pick: otherwise a missed weekend could strand a long task on a weekday.
// `history` is oldest first: [{ day, id, type, round }].
function picksThrough(tasks, history, day, random = Math.random) {
  if (!tasks.length) throw new Error('The task list is empty.');
  const result = [...history];
  let next = result.length ? addDays(result.at(-1).day, 1) : day;
  while (next <= day) {
    result.push(pickNext(tasks, result, next, random));
    next = addDays(next, 1);
  }
  return result;
}

module.exports = { picksThrough };
