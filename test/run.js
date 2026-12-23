// Tests for redzone.js: node test/run.js [another redzone.js]. No network: small made-up files, and the real table when it's there.
'use strict';
const fs = require('fs'), path = require('path'), os = require('os'), zlib = require('zlib');
const J = require(path.resolve(process.argv[2] || path.join(__dirname, '..', 'redzone.js')));
let bad = 0, n = 0; const check = (what, ok, info) => { n++; if (!ok) bad++; console.log((ok ? 'PASS ' : 'FAIL ') + what + (ok || info === undefined ? '' : '  → ' + JSON.stringify(info))); };
const COLS = ['play_id', 'desc'].concat(J.NEEDED), q = (v) => /[",\n]/.test(v) ? '"' + String(v).replace(/"/g, '""') + '"' : String(v);
const play = (o) => Object.assign({ play_id: 1, desc: 'x', season: 2026, season_type: 'REG', week: 1, posteam: 'DET', yardline_100: 10, two_point_attempt: 0, qb_kneel: 0, rush_attempt: 0, pass_attempt: 0, rusher_player_id: '', receiver_player_id: '', id: '' }, o);
const run_ = (id, y, o) => play(Object.assign({ rush_attempt: 1, rusher_player_id: id, id, yardline_100: y }, o)), pass = (id, y, o) => play(Object.assign({ pass_attempt: 1, receiver_player_id: id, id, yardline_100: y }, o));
const csv = (plays, cols) => [(cols || COLS).join(',')].concat(plays.map(p => (cols || COLS).map(c => q(p[c] === undefined ? '' : p[c])).join(','))).join('\n') + '\n';
const count = async (plays, cols) => J.count(csv(plays, cols).split('\n'), 2026), get = (r, week, team, id) => { const x = r.rows.find(x => x[1] === week && x[2] === team && x[3] === id); return x ? x.slice(4).join() : null; };
const fails = async (f) => { try { await f(); return ''; } catch (e) { return e.message; } };

(async () => {
  let r = await count([run_('A', 20), run_('A', 5), run_('A', 21), run_('B', 6), pass('C', 20), pass('C', 5), pass('C', 50)]);
  check('The 20 and the 5 count, the 21 and the 6 don\'t', get(r, 1, 'DET', 'A') === '2,1,0,0' && get(r, 1, 'DET', 'B') === '1,0,0,0' && get(r, 1, 'DET', 'C') === '0,0,2,1', r.rows);
  check('The team\'s row adds everyone up', get(r, 1, 'DET', '') === '3,1,2,1', get(r, 1, 'DET', ''));
  r = await count([run_('A', 2, { two_point_attempt: 1 }), pass('C', 2, { two_point_attempt: 1 }), run_('Q', 3, { qb_kneel: 1 }), run_('A', 2, { season_type: 'POST', week: 19 }), play({ pass_attempt: 1, yardline_100: 3 }), run_('A', 'NA'), run_('A', '')]);
  check('Left out: two-point tries, kneel-downs, the playoffs, sacks and passes to nobody, plays without a spot', r.rows.length === 1 && get(r, 1, 'DET', '') === '0,0,0,0' && r.lastWeek === 1, r.rows);
  r = await count([run_('', 4, { id: 'S' }), run_('NA', 4, { id: 'S' }), run_('', 4, { id: '' })]);
  check('A runner without an id: the id column; with neither, only the team\'s count', get(r, 1, 'DET', 'S') === '2,2,0,0' && get(r, 1, 'DET', '') === '3,3,0,0' && r.rows.length === 2, r.rows);
  r = await count([run_('A', 9), run_('A', 9, { posteam: 'CHI', week: 2 }), run_('B', 80, { posteam: 'GB', week: 2 }), play({ posteam: '', week: 2 })]);
  check('A player who changed teams has a row for each; a team without a red-zone play has a row of 0', get(r, 1, 'DET', 'A') === '1,0,0,0' && get(r, 2, 'CHI', 'A') === '1,0,0,0' && get(r, 2, 'GB', '') === '0,0,0,0' && get(r, 2, 'GB', 'B') === null && r.lastWeek === 2, r.rows);
  r = await count([run_('A', 9, { desc: 'Says "go", then\nruns, left' }), run_('A', 9, { desc: '5" short' })]); check('Commas, quotes and a line break in a play\'s text', get(r, 1, 'DET', 'A') === '2,0,0,0', r.rows);
  r = await count([run_('A', 9)], COLS.slice().reverse()); check('Columns in another order', get(r, 1, 'DET', 'A') === '1,0,0,0');
  for (const c of J.NEEDED) { const e = await fails(() => count([run_('A', 9)], COLS.filter(x => x !== c))); if (!e.includes('missing') || !e.includes(c)) check('Column ' + c + ' missing stops the run', false, e); }
  check('Any needed column missing stops the run', true);
  check('Another season\'s file stops the run', /season 2025/.test(await fails(() => count([run_('A', 9, { season: 2025 })]))));

  // Whole runs in a folder of their own
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'redzone-')), table = path.join(dir, 'redzone_2026.csv'), sf = path.join(dir, 'status.json'), read = (f) => fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : null;
  const many = (weeks, each) => { const l = []; for (let w = 1; w <= weeks; w++) for (let i = 0; i < each; i++) l.push(run_('P' + i, 9, { week: w })); return l; };
  const reply = (body, status) => async () => new Response(body, { status: status || 200 }), go = (f, season, now) => J.run({ season: season || 2026, out: dir, fetch: f, log() {}, now: now || new Date('2026-12-22T10:17:00Z') }), zip = (p) => zlib.gzipSync(csv(p));
  check('No file for a new season yet: ends quietly, writes nothing', await go(reply('', 404)) === 'none' && !fs.readdirSync(dir).length);
  check('The first run saves the table and its status', await go(reply(zip(many(3, 10)))) === 'saved' && read(table).startsWith(J.HEADERS.join() + '\n2026,1,DET,,10,0,0,0\n2026,1,DET,P0,1,0,0,0\n') && JSON.stringify(JSON.parse(read(sf))) === '{"season":2026,"lastWeek":3,"rows":33,"updated":"2026-12-22T10:17:00.000Z"}', read(sf));
  const t0 = read(table), s0 = read(sf), stays = () => read(table) === t0 && read(sf) === s0 && fs.readdirSync(dir).length === 2;
  check('The same numbers again: nothing is written', await go(reply(zip(many(3, 10))), 2026, new Date('2026-12-24T10:17:00Z')) === 'same' && stays());
  const stop = async (what, f, why) => { const e = await fails(() => go(f)); check(what + ': stops, the old table stays', why.test(e) && stays(), e); };
  await stop('The last week goes back', reply(zip(many(2, 20))), /went back from 3 to 2/);
  await stop('More than 10% of the rows gone', reply(zip(many(3, 8))), /from 33 rows to 27/);
  await stop('The table gone (404) when there was one', reply('', 404), /404/);
  await stop('The server fails', reply('', 500), /500/);
  await stop('A download cut off', reply(zip(many(3, 200)).subarray(0, 600)), /./);
  await stop('A web page instead of the file', reply('<html>Sorry</html>'), /./);
  await stop('An empty file', reply(zlib.gzipSync('')), /empty/);
  await stop('A column renamed', reply(zlib.gzipSync(csv(many(3, 10)).replace('yardline_100', 'yardline'))), /yardline_100/);
  await stop('Only the headings', reply(zip([])), /No regular-season plays/);
  check('A correction and a new week are saved, with a new time', await go(reply(zip(many(4, 9))), 2026, new Date('2026-12-29T10:17:00Z')) === 'saved' && JSON.parse(read(sf)).lastWeek === 4 && /12-29/.test(read(sf)));
  const s1 = read(sf); check('An older season, by hand: its own table, the status stays with the newest', await go(reply(zip(many(2, 5).map(p => Object.assign(p, { season: 2025 })))), 2025) === 'saved' && !!read(path.join(dir, 'redzone_2025.csv')) && read(sf) === s1);
  check('The next season: a new table and status, the old table stays', await go(reply(zip(many(1, 5).map(p => Object.assign(p, { season: 2027 })))), 2027) === 'saved' && JSON.parse(read(sf)).season === 2027 && !!read(table));
  fs.rmSync(dir, { recursive: true });
  check('The season is the year before until August', J.seasonOf(new Date('2027-07-31T12:00:00Z')) === 2026 && J.seasonOf(new Date('2027-08-01T12:00:00Z')) === 2027 && J.seasonOf(new Date('2027-01-05T12:00:00Z')) === 2026);

  // The real table through week 15: checked by hand 2026-12-23 against the app's plan (a scoring correction by the NFL can move one by 1)
  const real = path.join(__dirname, '..', 'redzone_2026.csv');
  if (fs.existsSync(real)) {
    const l = fs.readFileSync(real, 'utf8').trim().split(/\r?\n/).slice(1).map(x => x.split(',')).filter(x => Number(x[1]) <= 15), sum = (id) => [4, 5, 6].map(i => l.filter(x => x[3] === id).reduce((s, x) => s + Number(x[i]), 0));
    const want = JSON.parse(fs.readFileSync(path.join(__dirname, 'week15.json'), 'utf8')), off = want.filter(w => sum(w.id).some((v, i) => Math.abs(v - w.n[i]) > 1)); check('2026 through week 15: ' + want.length + ' players as checked by hand', !off.length, off.map(w => [w.name, w.n, sum(w.id)]));
    const by = {}; l.forEach(x => { const k = x[1] + x[2], s = by[k] = by[k] || [[0, 0, 0, 0], null]; if (x[3]) [4, 5, 6, 7].forEach((c, i) => s[0][i] += Number(x[c])); else s[1] = x.slice(4).map(Number); });
    check('Every team\'s row is at least its players together', Object.values(by).every(s => s[1] && s[0].every((v, i) => v <= s[1][i])));
  }
  console.log('\n' + (n - bad) + '/' + n + ' passed'); if (bad) process.exitCode = 1;
})();
