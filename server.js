'use strict';

const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const { dayAt, nextSwitch } = require('./lib/day');
const { picksThrough } = require('./lib/picker');

// OneDrive and virus scanners can lock a file for a moment.
const LOCK_ERRORS = new Set(['EBUSY', 'EPERM', 'EACCES']);
const LOCK_ATTEMPTS = 10;
const LOCK_WAIT_MS = 100;

// Synchronous on purpose: two requests at the day change can't both make a pick.
function retryLocked(action) {
  for (let attempt = 1; ; attempt++) {
    try {
      return action();
    } catch (error) {
      if (!LOCK_ERRORS.has(error.code) || attempt === LOCK_ATTEMPTS) throw error;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, LOCK_WAIT_MS);
    }
  }
}

// Some Windows editors start UTF-8 files with a byte order mark, which JSON.parse rejects.
function readJson(file) {
  return JSON.parse(retryLocked(() => fs.readFileSync(file, 'utf8')).replace(/^\uFEFF/, ''));
}

function readState(file) {
  let state;
  try {
    state = readJson(file);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw new Error(`Cannot read ${file}: ${error.message}`, { cause: error });
  }
  if (!state?.history?.length || !state.task) throw new Error(`${file} is not a valid history file.`);
  return state;
}

// Write beside the file, then swap it in, so a crash can't leave half a history.
function saveState(file, state) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.tmp`;
  retryLocked(() => fs.writeFileSync(temporary, `${JSON.stringify(state)}\n`, { flush: true }));
  retryLocked(() => fs.renameSync(temporary, file));
}

// Leaves out the fields that are only for choosing and editing tasks.
function publicTask({ id, title, minutes, type, suggestions = [] }) {
  return { id, title, minutes, type, suggestions };
}

// The saved state is the pick history plus a copy of today's task. The copy is what lets an edit to
// tasks.json, even deleting today's task, wait until the next day.
function createDailyTask({ tasksFile, historyFile, random = Math.random }) {
  let cached = null;

  return function taskAt(now) {
    const day = dayAt(now);
    if (!cached || cached.history.at(-1).day < day) {
      let state = readState(historyFile) ?? cached;
      if (!state || state.history.at(-1).day < day) {
        const { tasks } = readJson(tasksFile);
        const history = picksThrough(tasks, state?.history ?? [], day, random);
        const { id } = history.at(-1);
        state = { history, task: publicTask(tasks.find((task) => task.id === id)) };
        saveState(historyFile, state);
      }
      cached = state;
    }
    return { day: cached.history.at(-1).day, now, nextSwitch: nextSwitch(now), task: cached.task };
  };
}

function createServer({ taskAt, pageFile, clock = Date.now }) {
  return http.createServer((request, response) => {
    const send = (status, type, body) => {
      response.writeHead(status, {
        'Content-Type': `${type}; charset=utf-8`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      });
      response.end(body);
    };

    if (!['GET', 'HEAD'].includes(request.method)) {
      response.setHeader('Allow', 'GET, HEAD');
      return send(405, 'text/plain', 'Method not allowed');
    }

    // Only these two paths exist, so no other file in the folder can be requested.
    const route = request.url.split('?')[0];
    try {
      if (route === '/api/today') return send(200, 'application/json', JSON.stringify(taskAt(clock())));
      if (route === '/') return send(200, 'text/html', fs.readFileSync(pageFile));
      return send(404, 'text/plain', 'Not found');
    } catch (error) {
      if (route === '/' && error.code === 'ENOENT') return send(404, 'text/plain', 'Page not found');
      console.error(error);
      return send(503, 'application/json', JSON.stringify({ error: 'Temporarily unavailable' }));
    }
  });
}

function main() {
  const { PORT = '3000', HOST = '127.0.0.1', DATA_DIR = path.join(__dirname, 'data') } = process.env;
  const taskAt = createDailyTask({
    tasksFile: path.join(__dirname, 'tasks.json'),
    historyFile: path.join(DATA_DIR, 'history.json'),
  });
  const server = createServer({ taskAt, pageFile: path.join(__dirname, 'public', 'index.html') });

  server.on('error', (error) => {
    console.error(`Cannot start the server: ${error.message}`);
    process.exitCode = 1;
  });
  // Pick only once the port is ours, so a second copy started by mistake can't write to the history.
  server.listen(Number(PORT), HOST, () => {
    try {
      taskAt(Date.now());
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
      server.close();
      return;
    }
    console.log(`One Small Thing is running at http://${HOST}:${server.address().port}`);
  });
}

if (require.main === module) main();

module.exports = { createDailyTask, createServer };
