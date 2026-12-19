'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { dayAt, nextSwitch, addDays, isWeekend } = require('../lib/day');

const at = (iso) => Date.parse(iso);

// Offsets are written out so each expected value can be checked by eye.
const cases = [
  ['standard time', '2026-12-17T03:00:00-06:00', '2026-12-16', '2026-12-17'],
  ['daylight time', '2027-07-04T03:00:00-05:00', '2027-07-03', '2027-07-04'],
  ['clocks go forward', '2027-03-14T03:00:00-05:00', '2027-03-13', '2027-03-14'],
  ['day after clocks go forward', '2027-03-15T03:00:00-05:00', '2027-03-14', '2027-03-15'],
  ['clocks go back', '2027-11-07T03:00:00-06:00', '2027-11-06', '2027-11-07'],
  ['day after clocks go back', '2027-11-08T03:00:00-06:00', '2027-11-07', '2027-11-08'],
  ['new year', '2027-01-01T03:00:00-06:00', '2026-12-31', '2027-01-01'],
  ['leap day', '2028-02-29T03:00:00-06:00', '2028-02-28', '2028-02-29'],
  ['after leap day', '2028-03-01T03:00:00-06:00', '2028-02-29', '2028-03-01'],
];

for (const [name, iso, before, after] of cases) {
  test(`switches at 3:00 AM Central: ${name}`, () => {
    assert.equal(dayAt(at(iso) - 1), before);
    assert.equal(dayAt(at(iso)), after);
    assert.equal(nextSwitch(at(iso) - 1), at(iso));
    assert.ok(nextSwitch(at(iso)) > at(iso));
  });
}

test('midnight no longer changes the day', () => {
  for (const time of ['00:00:00', '01:00:00', '02:59:59']) {
    assert.equal(dayAt(at(`2026-12-17T${time}-06:00`)), '2026-12-16');
  }
});

test('the repeated 1 AM hour stays on the previous day both times', () => {
  for (const offset of ['-05:00', '-06:00']) {
    const now = at(`2027-11-07T01:30:00${offset}`);
    assert.equal(dayAt(now), '2027-11-06');
    assert.equal(nextSwitch(now), at('2027-11-07T03:00:00-06:00'));
  }
});

test('every switch from 2026 through 2036 is at exactly 3:00:00 AM and advances one day', () => {
  const clock = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Chicago', timeStyle: 'medium' });
  const lengths = new Map();
  let start = nextSwitch(at('2026-01-01T12:00:00Z'));
  while (start < at('2037-01-01T00:00:00Z')) {
    const next = nextSwitch(start);
    const day = dayAt(start);
    assert.equal(clock.format(start), '03:00:00');
    assert.equal(dayAt(next - 1), day);
    assert.equal(dayAt(next), addDays(day, 1));
    const hours = (next - start) / 3600000;
    lengths.set(hours, (lengths.get(hours) ?? 0) + 1);
    start = next;
  }
  assert.deepEqual([...lengths.keys()].sort(), [23, 24, 25]);
  assert.equal(lengths.get(23), 11);
  assert.equal(lengths.get(25), 11);
});

test('weekends are Saturday and Sunday', () => {
  const week = ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20'];
  assert.deepEqual(week.map(isWeekend), [false, false, false, false, false, true, true]);
});
