// Counts red-zone carries and targets per player and week from nflverse's play-by-play, for one season.
//   node redzone.js                     this season (August on: the year; before that: the year before)
//   node redzone.js 2026                that season
//   node redzone.js 2026 --file=x.csv   from a file on this computer (.csv or .csv.gz) instead of the download
//   --out=folder                        where the tables go (default: this folder)
// Writes redzone_<season>.csv and status.json. Node only, no packages. A bad download never replaces a good table: the run stops with an error and the files stay.
'use strict';
const fs = require('fs'), path = require('path'), zlib = require('zlib'), readline = require('readline'), { Readable } = require('stream');

const BASE = 'https://github.com/nflverse/nflverse-data/releases/download/';
const HEADERS = ['Season', 'Week', 'Team', 'GSIS ID', 'RZ Car', 'I5 Car', 'RZ Tgt', 'I5 Tgt'];
const NEEDED = ['season', 'season_type', 'week', 'posteam', 'yardline_100', 'two_point_attempt', 'qb_kneel', 'rush_attempt', 'pass_attempt', 'rusher_player_id', 'receiver_player_id', 'id'];
const MOST_LOST = 0.1;   // the table may lose at most this part of its rows

/** Splits one CSV line; quotes may hold commas and doubled quotes. */
function fields(line) {
  const out = []; let s = '', q = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { if (c !== '"') s += c; else if (line[i + 1] === '"') { s += '"'; i++; } else q = false; }
    else if (c === '"') q = true; else if (c === ',') { out.push(s); s = ''; } else s += c;
  }
  out.push(s); return out;
}
/** True while a quoted text is still open, so the record goes on in the next line. */
const isOpen = (text) => { let n = 0; for (let i = text.indexOf('"'); i > -1; i = text.indexOf('"', i + 1)) n++; return n % 2 === 1; };

/**
 * Reads the play-by-play, a line at a time. Returns { rows, lastWeek, plays }: one row per player and week with a red-zone carry or target, and one per team and week (GSIS ID
 * empty) with the team's totals, 0 included. The whole season is counted again every time. lines: anything that gives lines (for await).
 */
async function count(lines, season) {
  let at = null, held = '', plays = 0, lastWeek = 0; const rows = new Map();
  const row = (week, team, id) => { const k = week + '|' + team + '|' + id; if (!rows.has(k)) rows.set(k, [season, week, team, id, 0, 0, 0, 0]); return rows.get(k); };
  for await (const line of lines) {
    const text = held ? held + '\n' + line : line; if (isOpen(text)) { held = text; continue; } held = ''; if (!text) continue;
    const f = fields(text);
    if (!at) {
      f[0] = f[0].replace(/^\uFEFF/, ''); at = {}; NEEDED.forEach(c => at[c] = f.indexOf(c));
      const gone = NEEDED.filter(c => at[c] < 0); if (gone.length) throw new Error('Columns missing in the play-by-play: ' + gone.join(', '));
      at.n = f.length; continue;
    }
    if (f.length !== at.n) throw new Error('A line has ' + f.length + ' columns instead of ' + at.n);
    const v = (c) => f[at[c]], is = (c) => Number(v(c)) === 1;
    if (Number(v('season')) !== season) throw new Error('The file has season ' + v('season') + ', not ' + season);
    if (v('season_type') !== 'REG') continue;
    const team = v('posteam'), week = Number(v('week')); plays++; if (!team || team === 'NA') continue;
    lastWeek = Math.max(lastWeek, week); const all = row(week, team, '');   // every team that played has a row, so 0 is a real 0
    const yard = v('yardline_100'); if (yard === '' || yard === 'NA' || Number(yard) > 20 || is('two_point_attempt') || is('qb_kneel')) continue;
    const near = Number(yard) <= 5, known = (x) => x && x !== 'NA' ? x : '';
    const add = (id, i) => [all].concat(id ? [row(week, team, id)] : []).forEach(r => { r[i]++; if (near) r[i + 1]++; });
    if (is('rush_attempt')) add(known(v('rusher_player_id')) || known(v('id')), 4);   // scrambles count
    if (is('pass_attempt') && known(v('receiver_player_id'))) add(v('receiver_player_id'), 6);
  }
  if (held) throw new Error('The file stops in the middle of a line');
  if (!at) throw new Error('The file is empty');
  return { rows: [...rows.values()].sort((a, b) => a[1] - b[1] || (a[2] < b[2] ? -1 : a[2] > b[2] ? 1 : 0) || (a[3] < b[3] ? -1 : a[3] > b[3] ? 1 : 0)), lastWeek, plays };
}

const toCsv = (rows) => [HEADERS].concat(rows).map(r => r.join(',')).join('\n') + '\n';
/** The table already there: { rows, lastWeek }, null when there is none. */
function readTable(file) {
  if (!fs.existsSync(file)) return null;
  const l = fs.readFileSync(file, 'utf8').trim().split(/\r?\n/).slice(1).map(x => x.split(','));
  return { rows: l.length, lastWeek: l.reduce((m, r) => Math.max(m, Number(r[1]) || 0), 0) };
}
/** Why the new table may not replace the old one; '' when it may. */
function worse(old, now) {
  if (!now.rows.length) return 'No regular-season plays in the file';
  if (!old || !old.rows) return '';
  if (now.lastWeek < old.lastWeek) return 'The last week went back from ' + old.lastWeek + ' to ' + now.lastWeek;
  if (now.rows.length < old.rows * (1 - MOST_LOST)) return 'The table went from ' + old.rows + ' rows to ' + now.rows.length;
  return '';
}
/** Written beside the old file, then put in its place, so a run that stops never leaves half a file. */
function save(file, text) { fs.writeFileSync(file + '.tmp', text); fs.renameSync(file + '.tmp', file); }

/** The season nflverse is on: a new one starts in August. */
const seasonOf = (d) => d.getUTCMonth() >= 7 ? d.getUTCFullYear() : d.getUTCFullYear() - 1;

function linesOf(stream, zipped) {
  const plain = zipped ? zlib.createGunzip() : null;
  if (!plain) return readline.createInterface({ input: stream, crlfDelay: Infinity });
  stream.on('error', e => plain.destroy(e)); stream.pipe(plain);
  return (async function* () {   // by hand, because readline hides an error in the zip
    const dec = new (require('string_decoder').StringDecoder)('utf8'); let rest = '';
    for await (const b of plain) { const l = (rest + dec.write(b)).split('\n'); rest = l.pop(); for (const x of l) yield x.replace(/\r$/, ''); }
    rest += dec.end(); if (rest) yield rest.replace(/\r$/, '');
  })();
}

/** One run. o: { season, file, out, now, fetch, log }. Returns 'saved', 'same' (nothing changed) or 'none' (no file for this season yet); throws when something is wrong. */
async function run(o) {
  const log = o.log || console.log, table = path.join(o.out, 'redzone_' + o.season + '.csv'), old = readTable(table); let stream, zipped = true;
  if (o.file) { stream = fs.createReadStream(o.file); zipped = /\.gz$/.test(o.file); }
  else {
    const url = BASE + 'pbp/play_by_play_' + o.season + '.csv.gz', r = await (o.fetch || fetch)(url);
    if (r.status === 404 && !old) { log('No play-by-play for ' + o.season + ' yet. Nothing to do.'); return 'none'; }
    if (!r.ok) throw new Error('The download failed: ' + r.status + ' for ' + url);
    stream = Readable.fromWeb(r.body);
  }
  const got = await count(linesOf(stream, zipped), o.season), why = worse(old, got); if (why) throw new Error(why + '. The old table stays.');
  const text = toCsv(got.rows), same = old && fs.readFileSync(table, 'utf8') === text;
  if (!same) save(table, text);
  const status = { season: o.season, lastWeek: got.lastWeek, rows: got.rows.length, updated: (o.now || new Date()).toISOString() }, sf = path.join(o.out, 'status.json');
  const was = fs.existsSync(sf) ? JSON.parse(fs.readFileSync(sf, 'utf8')) : null;
  // The app downloads the table again only when this changes. An older season, run by hand, leaves it alone
  if (!was || o.season > was.season || o.season === was.season && !same) save(sf, JSON.stringify(status, null, 1) + '\n');
  log((same ? 'No change: ' : 'Saved: ') + o.season + ' through week ' + got.lastWeek + ', ' + got.rows.length + ' rows from ' + got.plays + ' plays.');
  return same ? 'same' : 'saved';
}

module.exports = { run, count, fields, worse, seasonOf, toCsv, linesOf, HEADERS, NEEDED };
if (require.main === module) {
  const args = process.argv.slice(2), opt = (k) => (args.find(a => a.startsWith('--' + k + '=')) || '').slice(k.length + 3), given = args.find(a => /^\d{4}$/.test(a));
  run({ season: given ? Number(given) : seasonOf(new Date()), file: opt('file'), out: opt('out') || __dirname }).catch(e => { console.error('STOPPED: ' + e.message); process.exitCode = 1; });
}
