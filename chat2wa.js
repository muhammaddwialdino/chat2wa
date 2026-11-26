#!/usr/bin/env node
'use strict';

const fs = require('fs');

const HELP = `Usage: node chat2wa.js <input|-> [-o out.txt]
       [--tz <jam>] [--quote-limit <N>]

  <input>            file JSONL (atau array JSON), '-' = stdin
  -o, --output FILE  tulis ke FILE (default stdout)
  --tz N             offset zona waktu jam, -14..14 (default 0)
  --quote-limit N    batas panjang kutipan balasan, 0 = tak terbatas
  -h, --help         bantuan
`;

function die(msg, code = 2) {
  process.stderr.write(`Error: ${msg}\n`);
  process.exit(code);
}

function parseArgs(argv) {
  const o = { input: null, output: null, tz: 0, quoteLimit: 0 };
  const takes = new Set(['-o', '--output', '--tz', '--quote-limit']);
  for (let i = 0; i < argv.length; i++) {
    let a = argv[i], val = null;
    const eq = a.indexOf('=');
    if (a.startsWith('--') && eq !== -1) { val = a.slice(eq + 1); a = a.slice(0, eq); }
    if (a === '-h' || a === '--help') { process.stdout.write(HELP); process.exit(0); }
    if (takes.has(a)) {
      if (val === null) {
        if (i + 1 >= argv.length) die(`opsi ${a} membutuhkan nilai`);
        val = argv[++i];
      }
      if (val === '') die(`opsi ${a} butuh nilai non-kosong`);
      switch (a) {
        case '-o': case '--output': o.output = val; break;
        case '--tz': {
          const n = Number(val);
          if (!Number.isFinite(n) || n < -14 || n > 14)
            die(`--tz harus angka -14..14, bukan '${val}'`);
          o.tz = n; break;
        }
        case '--quote-limit': {
          const n = Number(val);
          if (!Number.isInteger(n) || n < 0)
            die(`--quote-limit harus bulat >= 0, bukan '${val}'`);
          o.quoteLimit = n; break;
        }
      }
    } else if (a.startsWith('-') && a !== '-') {
      die(`opsi tidak dikenal: ${a}`);
    } else {
      if (o.input) die(`input ganda: '${o.input}' dan '${a}'`);
      o.input = a;
    }
  }
  if (!o.input) die('input wajib (file atau -)');
  return o;
}

const opts = parseArgs(process.argv.slice(2));

let raw;
try {
  raw = fs.readFileSync(opts.input === '-' ? 0 : opts.input, 'utf8');
} catch (e) { die(`gagal membaca '${opts.input}': ${e.message}`); }
raw = raw.replace(/^\uFEFF/, '');

// ---------- parsing ----------
const msgs = [];
const seen = new Set();
function ingest(o) {
  if (!o || typeof o !== 'object' || !o.msg_type) return;
  const id = o.msg_id ?? o.mid;
  const key = id != null ? String(id)
    : `${o.server_ts ?? ''}_${o.from_id ?? ''}_${o.msg_type}_${(o.text && o.text.text) || ''}`;
  if (seen.has(key)) return;
  seen.add(key);
  msgs.push(o);
}
if (raw.trimStart().startsWith('[')) {
  let arr;
  try { arr = JSON.parse(raw); } catch (e) { die(`JSON array tidak valid: ${e.message}`); }
  if (Array.isArray(arr)) arr.forEach(ingest);
} else {
  for (const line of raw.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t[0] !== '{') continue;
    let o; try { o = JSON.parse(t); } catch { continue; }
    ingest(o);
  }
}

// ---------- waktu ----------
function epochMs(o) {
  if (o.server_ts != null) {
    const n = Number(o.server_ts);
    if (Number.isFinite(n)) return n < 1e12 ? n * 1000 : n;
  }
  if (typeof o.server_time === 'string') {
    const m = o.server_time.match(
      /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2}):(\d{2})(Z|[+-]\d{2}:?\d{2})?/
    );
    if (m) {
      const [, Y, Mo, D, H, Mi, S, off] = m;
      let ms = Date.UTC(+Y, +Mo-1, +D, +H, +Mi, +S);
      if (off && off !== 'Z') {
        const sgn = off[0] === '-' ? -1 : 1;
        const hh = +off.slice(1,3);
        const mm = +off.replace(':', '').slice(3,5) || 0;
        ms -= sgn * (hh*60 + mm) * 60000;
      }
      return ms;
    }
  }
  return null;
}

msgs.sort((a, b) => {
  const da = epochMs(a), db = epochMs(b);
  const na = da == null ? Infinity : da, nb = db == null ? Infinity : db;
  if (na !== nb) return na - nb;
  return (Number(a.seq ?? a.msg_id ?? 0) || 0) - (Number(b.seq ?? b.msg_id ?? 0) || 0);
});

const pad = n => String(n).padStart(2, '0');
function tsOf(o) {
  const ms = epochMs(o);
  if (ms == null) return null;
  const d = new Date(ms + opts.tz * 3600 * 1000);
  if (!Number.isFinite(d.getTime())) return null;
  return {
    day: `${pad(d.getUTCDate())}/${pad(d.getUTCMonth()+1)}/${d.getUTCFullYear()}`,
    time: `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`,
  };
}

// ---------- teks ----------
const flatten = s => s ? s.split(/\r?\n/).map(x => x.trim()).filter(Boolean).join(' ') : '';
function truncate(s, n) {
  if (n <= 0) return s;
  const a = Array.from(s);
  return a.length > n ? a.slice(0, n).join('') + '…' : s;
}

const LABELS = {
  image: '[gambar]', sticker: '[stiker]', audio: '[audio]', video: '[video]',
  document: '[dokumen]', location: '[lokasi]', contact: '[kontak]',
  voip: d => `[panggilan ${d || '?'}]`,
};
const labelOf = o => {
  const L = LABELS[o.msg_type];
  if (typeof L === 'function') return L(o.voip && o.voip.duration);
  return L || `[${o.msg_type}]`;
};

function plainShort(o) {
  if (!o) return '';
  let s;
  if (o.msg_type === 'text') s = (o.text && o.text.text) || '';
  else if (o.msg_type === 'retract') {
    let c = '';
    try { c = (JSON.parse((o.retract && o.retract.msg_content) || '{}').text) || ''; } catch {}
    s = '[pesan ditarik]' + (c ? ' ' + c : '');
  } else if (typeof o.text === 'string') s = o.text;
  else s = labelOf(o);
  return truncate(flatten(s), opts.quoteLimit);
}

function body(o) {
  if (o.msg_type === 'text') return (o.text && o.text.text) || '';
  return labelOf(o);
}

function replyPrefix(ri) {
  if (!ri) return '';
  const nick = ri.from_nickname || (ri.from_id != null ? `user_${ri.from_id}` : '?');
  const txt = plainShort(ri);
  if (!txt) return '';
  return `(balas ${nick}: "${txt.replace(/"/g, "'")}") `;
}

// ---------- output ----------
const out = [];
let lastDay = null, skippedNoTs = 0;
for (const o of msgs) {
  if (o.msg_type === 'retract') continue;
  const b = body(o);
  if (!b) continue;
  const ts = tsOf(o);
  if (!ts) { skippedNoTs++; continue; }
  if (ts.day !== lastDay) {
    if (lastDay !== null) out.push('');
    out.push(`=== ${ts.day} ===`);
    lastDay = ts.day;
  }
  const name = o.from_nickname || (o.from_id != null ? `user_${o.from_id}` : '?');
  out.push(`[${ts.time}] ${name}: ${replyPrefix(o.reply_info)}${flatten(b)}`);
}

const result = out.length ? out.join('\n') + '\n' : '';
if (opts.output) {
  const tmp = opts.output + '.tmp';
  try { fs.writeFileSync(tmp, result, 'utf8'); fs.renameSync(tmp, opts.output); }
  catch (e) { die(`gagal menulis '${opts.output}': ${e.message}`); }
  process.stderr.write(`OK -> ${opts.output}\n`);
} else {
  process.stdout.write(result);
}
if (skippedNoTs) process.stderr.write(`Peringatan: ${skippedNoTs} pesan tanpa timestamp valid dilewati.\n`);