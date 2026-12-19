'use strict';

// The site's day runs from 3:00 AM to 3:00 AM Central. Days are 'YYYY-MM-DD' strings.
const SWITCH_HOUR = 3;
const HOUR_MS = 3600000;
const CDT_OFFSET_HOURS = 5;

const centralFormat = new Intl.DateTimeFormat('en-US', {
  timeZone: 'America/Chicago', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', hourCycle: 'h23',
});

function centralParts(instant) {
  return Object.fromEntries(centralFormat.formatToParts(instant).map((p) => [p.type, Number(p.value)]));
}

// Read the Central clock. Subtracting three hours from the instant is wrong for an hour on both DST days.
function dayAt(now) {
  const { year, month, day, hour } = centralParts(now);
  const date = hour < SWITCH_HOUR ? day - 1 : day;
  return new Date(Date.UTC(year, month - 1, date)).toISOString().slice(0, 10);
}

function addDays(day, count) {
  const date = new Date(day);
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}

// 3:00 AM Central is 08:00 UTC in daylight time and 09:00 UTC in standard time.
function nextSwitch(now) {
  const daylight = Date.parse(addDays(dayAt(now), 1)) + (SWITCH_HOUR + CDT_OFFSET_HOURS) * HOUR_MS;
  return centralParts(daylight).hour === SWITCH_HOUR ? daylight : daylight + HOUR_MS;
}

function isWeekend(day) {
  return [0, 6].includes(new Date(day).getUTCDay());
}

module.exports = { dayAt, nextSwitch, addDays, isWeekend };
