// Backup of the diary on the Raspberry Pi, to this computer. Without it, a broken memory card takes every reading, meal
// and note with it. Run from the project folder:
//
//   node pc/backup.js                    fetch a backup now
//   node pc/backup.js --list             the backups that exist
//   node pc/backup.js --restore latest   unpack one (or --restore 2026-12-12) to a new folder; changes nothing on the Pi
//   node pc/backup.js --install          run by itself every day at 12:00 and at login (Windows, hidden). --uninstall stops it
//   node pc/backup.js --from data        back up a local data folder instead of the Pi
//
// What: the readings, the log with meals and notes, the sensor starts and the meal names the bot has learned.
// Never the LibreLinkUp login, the Telegram bot token or the passcode: after a restore you log in and connect the bot again.
// Where: the folder Glucose-backup next to the project folder (BACKUP_DIR changes it), one folder per day. The last 30
// days are kept, and the first backup of each of the last 12 months.
// Every backup is read back and checked before it counts. The result is written to data/backup-ok.json on the Pi, so that
// the dashboard can say when the last one was and warn when they stop.
const fs = require('fs'), path = require('path'), zlib = require('zlib'), crypto = require('crypto'), cp = require('child_process');
const ROOT = path.join(__dirname, '..'), OUT = path.resolve(process.env.BACKUP_DIR || path.join(ROOT, '..', 'Glucose-backup'));
const PI = process.env.BACKUP_PI || 'pi', DATA = process.env.BACKUP_DATA || 'glucose/data'; // the name in .ssh/config, and the folder there
const TASK = 'Glucose backup', DAYS = 30, MONTHS = 12, DAY = /^\d{4}-\d\d-\d\d(T\d{4})?$/;
const args = process.argv.slice(2), has = a => args.includes(a), val = a => args[args.indexOf(a) + 1];
const p2 = n => String(n).padStart(2, '0'), ymd = d => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
const folders = () => fs.existsSync(OUT) ? fs.readdirSync(OUT).filter(f => DAY.test(f) && fs.existsSync(path.join(OUT, f, 'info.json'))).sort() : [];
const info = f => JSON.parse(fs.readFileSync(path.join(OUT, f, 'info.json'), 'utf8'));
const run = (cmd, a, opt = {}) => { const r = cp.spawnSync(cmd, a, { encoding: 'utf8', timeout: 18e4, windowsHide: true, maxBuffer: 1 << 26, ...opt }); if (r.error || r.status) throw new Error(`${cmd}: ${((r.error && r.error.message) || r.stderr || 'exit ' + r.status).trim().split('\n')[0]}`); return r.stdout; };
const ssh = (c, input) => run('ssh', ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15', PI, c], { input });

// The files, as they are on the Pi (or in a local folder), in a temporary folder
function fetchTo(dir, from) {
  if (from) {
    for (const f of ['db.json', 'readings.jsonl', 'sensors.json']) if (f !== 'sensors.json' || fs.existsSync(path.join(from, f))) fs.copyFileSync(path.join(from, f), path.join(dir, f));
    const t = path.join(from, 'telegram.json'); return fs.existsSync(t) ? JSON.parse(fs.readFileSync(t, 'utf8')).alias || {} : {};
  }
  run('scp', ['-q', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=15', `${PI}:${DATA}/db.json`, `${PI}:${DATA}/readings.jsonl`, dir]);
  try { run('scp', ['-q', '-o', 'BatchMode=yes', `${PI}:${DATA}/sensors.json`, dir]); } catch {} // not there until the first sensor change
  // Only the names are read out of telegram.json. The token never leaves the Pi.
  try { return JSON.parse(ssh(`cd ${DATA} && node -p "JSON.stringify(JSON.parse(require('fs').readFileSync('telegram.json','utf8')).alias||{})"`)); } catch { return {}; }
}
// Reads a backup the way the server reads its data. Throws when it could not be used.
function check(db, text) {
  const o = JSON.parse(db); if (!o || !['meals', 'log', 'notes'].every(k => Array.isArray(o[k]))) throw new Error('db.json is not a valid diary');
  const lines = text.split('\n').filter(Boolean); let last = 0, bad = 0;
  for (const l of lines) { let r; try { r = JSON.parse(l); } catch {} if (Array.isArray(r) && r[0] > 0 && r[1] > 0) last = Math.max(last, r[0]); else bad++; }
  if (bad > lines.length / 100) throw new Error(`${bad} of ${lines.length} readings cannot be read`);
  return { readings: lines.length - bad, lastReading: last, log: o.log.length, notes: o.notes.length, meals: o.meals.length };
}
function backup(from) {
  fs.mkdirSync(OUT, { recursive: true });
  for (const f of fs.readdirSync(OUT)) if (f.startsWith('.partial-')) fs.rmSync(path.join(OUT, f), { recursive: true, force: true }); // an interrupted run
  const tmp = fs.mkdtempSync(path.join(OUT, '.partial-'));
  try {
    const names = fetchTo(tmp, from), db = fs.readFileSync(path.join(tmp, 'db.json'), 'utf8');
    let text = fs.readFileSync(path.join(tmp, 'readings.jsonl'), 'utf8'); text = text.slice(0, text.lastIndexOf('\n') + 1); // a last line that was being written
    const now = new Date(), n = { t: now.getTime(), ...check(db, text) }, old = folders().map(f => [f, info(f)]);
    // Readings are only ever added, so fewer than before means something is wrong. A log that lost a fifth is worth a look too.
    const most = Math.max(0, ...old.map(([, i]) => i.readings)), prev = old.length ? old[old.length - 1][1] : null;
    if (n.readings < most * .99) n.warn = `${n.readings} readings, but an earlier backup has ${most}`;
    else if (prev && prev.log >= 10 && n.log < prev.log * .8) n.warn = `${n.log} logged meals and doses, but the backup before had ${prev.log}`;
    fs.writeFileSync(path.join(tmp, 'readings.jsonl.gz'), zlib.gzipSync(text)); fs.rmSync(path.join(tmp, 'readings.jsonl'));
    fs.writeFileSync(path.join(tmp, 'names.json'), JSON.stringify(names));
    n.sha = { db: sha(db), readings: sha(text) };
    fs.writeFileSync(path.join(tmp, 'info.json'), JSON.stringify(n, null, 1));
    verify(tmp);
    // Once a day: today's folder is replaced. One with a warning gets its own folder instead and removes nothing.
    const day = ymd(now) + (n.warn ? `T${p2(now.getHours())}${p2(now.getMinutes())}` : ''), to = path.join(OUT, day), aside = path.join(OUT, '.partial-old');
    if (fs.existsSync(to)) fs.renameSync(to, aside);
    fs.renameSync(tmp, to); fs.rmSync(aside, { recursive: true, force: true });
    if (!n.warn) prune();
    const stamp = { t: n.t, kept: folders().length, readings: n.readings, log: n.log, ...(n.warn && { warn: n.warn }) };
    if (from) fs.writeFileSync(path.join(from, 'backup-ok.json'), JSON.stringify(stamp)); else ssh(`cat > ${DATA}/.backup-ok.tmp && mv ${DATA}/.backup-ok.tmp ${DATA}/backup-ok.json`, JSON.stringify(stamp));
    return { to, n };
  } catch (e) { fs.rmSync(tmp, { recursive: true, force: true }); throw e; }
}
// Reads the files back from the disk and compares them with what was fetched
function verify(dir) {
  const i = JSON.parse(fs.readFileSync(path.join(dir, 'info.json'), 'utf8')), db = fs.readFileSync(path.join(dir, 'db.json'), 'utf8'), text = zlib.gunzipSync(fs.readFileSync(path.join(dir, 'readings.jsonl.gz'))).toString('utf8');
  if (sha(db) !== i.sha.db || sha(text) !== i.sha.readings) throw new Error(`${dir} does not match its checksum`);
  check(db, text); return { i, db, text };
}
// The last 30 days, and the first backup of each of the last 12 months
function prune() {
  const all = folders(), keep = new Set(all.slice(-DAYS)), first = new Map(); for (const f of all) if (!first.has(f.slice(0, 7))) first.set(f.slice(0, 7), f);
  for (const f of [...first.values()].slice(-MONTHS)) keep.add(f);
  for (const f of all) if (!keep.has(f)) fs.rmSync(path.join(OUT, f), { recursive: true, force: true });
}
function restore(which) {
  const f = which === 'latest' ? folders().pop() : which; if (!f || !folders().includes(f)) throw new Error(`there is no backup ${which || ''}. See --list`);
  const { i, db, text } = verify(path.join(OUT, f)), to = path.join(OUT, `restored-${f}-${Date.now().toString(36)}`);
  fs.mkdirSync(to); fs.writeFileSync(path.join(to, 'db.json'), db); fs.writeFileSync(path.join(to, 'readings.jsonl'), text);
  const s = path.join(OUT, f, 'sensors.json'); if (fs.existsSync(s)) fs.copyFileSync(s, path.join(to, 'sensors.json'));
  // The learned names, in a telegram.json without a token. Only for a data folder that has no telegram.json of its own.
  fs.writeFileSync(path.join(to, 'telegram.json'), JSON.stringify({ alias: JSON.parse(fs.readFileSync(path.join(OUT, f, 'names.json'), 'utf8')) }));
  return { to, i };
}
// A task for the logged-in user, no administrator needed. A day when the computer was off is made up for later.
function schedule(on) {
  if (process.platform !== 'win32') throw new Error('--install is for Windows. Elsewhere, add "node pc/backup.js" to cron.');
  const q = s => `'${String(s).replace(/'/g, "''")}'`, vbs = path.join(__dirname, 'backup-hidden.vbs');
  const ps = on ? [`$a = New-ScheduledTaskAction -Execute 'wscript.exe' -Argument ${q(`"${vbs}"`)}`,
    '$l = New-ScheduledTaskTrigger -AtLogOn -User "$env:USERDOMAIN\\$env:USERNAME"; $l.Delay = \'PT5M\'', '$d = New-ScheduledTaskTrigger -Daily -At 12:00',
    '$s = New-ScheduledTaskSettingsSet -StartWhenAvailable -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -RestartCount 3 -RestartInterval (New-TimeSpan -Minutes 30) -ExecutionTimeLimit (New-TimeSpan -Minutes 15)',
    `Register-ScheduledTask -TaskName ${q(TASK)} -Description 'Copies the glucose diary from the Raspberry Pi to this computer' -Action $a -Trigger $l, $d -Settings $s -Force | Out-Null`]
    : [`Unregister-ScheduledTask -TaskName ${q(TASK)} -Confirm:$false`];
  run('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "$ErrorActionPreference = 'Stop'; " + ps.join('; ')]);
}
const log = s => { console.log(s); if (has('--quiet')) { const f = path.join(OUT, 'backup.log'), old = fs.existsSync(f) ? fs.readFileSync(f, 'utf8').split('\n').slice(-200) : []; fs.mkdirSync(OUT, { recursive: true }); fs.writeFileSync(f, [...old.filter(Boolean), `${ymd(new Date())} ${new Date().toTimeString().slice(0, 5)} ${s}`].join('\n') + '\n'); } };
const about = i => `${i.readings} readings, ${i.log} logged meals and doses, ${i.notes} notes`;
try {
  if (has('--list')) { const l = folders(); console.log(l.length ? l.map(f => `${f}  ${about(info(f))}${info(f).warn ? '  CHECK: ' + info(f).warn : ''}`).join('\n') : 'No backups yet.'); console.log(OUT); }
  else if (has('--restore')) { const { to, i } = restore(val('--restore')); console.log(`Unpacked and checked: ${about(i)}.\n${to}\nNothing was changed on the Pi. See "Backup" in pi/README.md for how to put it back.`); }
  else if (has('--install')) { schedule(true); console.log(`Done. "${TASK}" runs every day at 12:00 and 5 minutes after login. --uninstall removes it.`); }
  else if (has('--uninstall')) { schedule(false); console.log('Removed. The backups are still there.'); }
  else { const { to, n } = backup(has('--from') && path.resolve(val('--from'))); log(`${n.warn ? 'CHECK: ' + n.warn + '. Saved anyway' : 'OK'}: ${about(n)} in ${to}`); }
} catch (e) { log('FAILED: ' + e.message); process.exitCode = 1; }
