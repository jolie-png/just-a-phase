// Finds plays you were probably asleep for. Runs in the browser and in Node; sends nothing anywhere.
(function (root) {
  const H = 3600e3;
  const TOUCH_START = new Set(['clickrow', 'fwdbtn', 'backbtn', 'playbtn', 'remote', 'appload', 'click-row', 'popup', 'uriopen', 'persisted']);
  const TOUCH_END = new Set(['fwdbtn', 'backbtn', 'endplay', 'logout']);
  // Keep only what the filter needs. IP address, username and location are dropped here.
  function parse(rows) {
    const out = [];
    for (const r of rows) {
      const track = r.master_metadata_track_name || r.episode_name, artist = r.master_metadata_album_artist_name || r.episode_show_name;
      const end = Date.parse(r.ts), ms = +r.ms_played;
      if (!track || !artist || !(end > 0) || !(ms >= 0)) continue;
      out.push({ end, ms, track: String(track), artist: String(artist), rs: r.reason_start || '', re: r.reason_end || '', skip: !!r.skipped });
    }
    return out;
  }
  const hourIn = tz => { // fast local hour: look the offset up once per day
    const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }), memo = new Map();
    return t => { const k = Math.floor(t / (6 * H)); let o = memo.get(k); if (o === undefined) { const b = k * 6 * H, p = Object.fromEntries(f.formatToParts(b).map(x => [x.type, +x.value])); o = (p.hour + p.minute / 60 - (b / H) % 24 + 48) % 24; memo.set(k, o); } return ((t / H) % 24 + o) % 24; };
  };
  const inWindow = (h, a, b) => a <= b ? h >= a && h < b : h >= a || h < b;

  function run(plays, opt = {}) {
    const o = { tz: 'UTC', bed: 23, wake: 7, fixes: {}, ...opt }, hour = hourIn(o.tz);
    const P = plays.slice().sort((a, b) => a.end - b.end), n = P.length, start = P.map(p => p.end - p.ms);
    // 1. Signs of life: does a person touch the player between track i-1 and i?
    const first = new Uint8Array(n), touch = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      const gap = i ? start[i] - P[i - 1].end : Infinity;
      first[i] = gap > 20 * 60e3 ? 1 : 0;
      touch[i] = first[i] || TOUCH_START.has(P[i].rs) || (i && (TOUCH_END.has(P[i - 1].re) || P[i - 1].skip)) || gap > 45e3 ? 1 : 0;
    }
    // 2. Your normal tapping rate, from daytime listening. Taps within 2 minutes count once.
    let taps = 2, hours = .5, last = 0;
    for (let i = 0; i < n; i++) if (inWindow(hour(P[i].end), 9, 21)) { hours += P[i].ms / H; if (touch[i] && !first[i] && start[i] - last > 120e3) { taps++; last = start[i]; } }
    const rate = Math.min(12, Math.max(.5, taps / hours));
    // 3. For each stretch with no touch, weigh "awake throughout" against "fell asleep during track k".
    const credit = new Float64Array(n).fill(1), nights = [];
    for (let s = 0; s < n;) {
      let e = s + 1; while (e < n && !touch[e]) e++;
      const t0 = start[s], L = (P[e - 1].end - t0) / H, ended = e < n && !first[e] || TOUCH_END.has(P[e - 1].re) || P[e - 1].skip; // did a touch end the stretch?
      if (L > .4) {
        let alive = 1; const w = [];
        for (let i = s; i < e; i++) {
          const d = P[i].ms / H, mid = (start[i] + P[i].ms / 2 - t0) / H, hz = inWindow(hour(start[i]), (o.bed + 23) % 24, o.wake) ? (o.hz ?? .2) : .02 * (o.hz ?? .2), p = 1 - Math.exp(-hz * d), rest = L - mid;
          w.push(alive * p * Math.exp(-rate * mid) * (ended ? Math.min(1, rest / (o.nap ?? 3)) ** 2 : 1)); alive *= 1 - p;
        }
        const awake = alive * Math.exp(-rate * L), sum = w.reduce((a, b) => a + b, awake);
        let left = 1, best = -1, slept = 0;
        for (let i = s; i < e; i++) { const q = w[i - s] / sum; credit[i] = Math.max(0, left - q / 2); left -= q; if (best < 0 && left < .5) best = i - s; slept += (1 - credit[i]) * P[i].ms; }
        if (slept > 20 * 60e3 && best >= 0) nights.push({ s, e, id: String(t0), guess: best, slept });
        const fx = o.fixes[t0]; if (fx !== undefined) for (let i = s; i < e; i++) credit[i] = fx === 'awake' || i - s < fx ? 1 : 0;
      }
      s = e;
    }
    return { P, start, credit, nights, rate, hour, touch };
  }
  function tally(res, by, from = -Infinity, to = Infinity) {
    const m = new Map(); let all = 0, kept = 0;
    res.P.forEach((p, i) => { if (p.ms < 30e3 || p.end < from || p.end >= to) return; const k = by === 'track' ? p.track + '\u0000' + p.artist : p.artist, r = m.get(k) || m.set(k, { name: by === 'track' ? p.track : p.artist, sub: by === 'track' ? p.artist : '', all: 0, kept: 0 }).get(k); r.all++; r.kept += res.credit[i]; all++; kept += res.credit[i]; });
    return { rows: [...m.values()], all, kept };
  }
  // Did an artist stick? Judged on awake plays only: still 3+ plays about six months after the first one (days 150-209),
  // or in the last 60 days of the history. Newer artists get odds from real 2023 Deezer listening histories instead:
  // share of 43,887 new-artist binges (5+ plays in two weeks, 32,102 people) that lasted, by how many of the first 14 days had a play.
  // Here "new" means no plays in at least the first 60 days of that person's data. Data: zenodo.org/records/17154089.
  const ODDS = [[1, 17], [2, 25], [3, 29], [5, 30], [8, 37], [14, 43]];
  function phases(res) {
    const D = 24 * H, m = new Map(), sum = new Map(), n = res.P.length, t0 = n ? res.P[0].end : 0, t1 = n ? res.P[n - 1].end : 0;
    res.P.forEach((p, i) => { if (p.ms < 30e3) return; sum.set(p.artist, (sum.get(p.artist) || 0) + res.credit[i]); if (res.credit[i] < .5) return; (m.get(p.artist) || m.set(p.artist, []).get(p.artist)).push(p.end); });
    const out = new Map(), weeks = Math.max(1, Math.ceil((t1 - t0) / (7 * D)));
    for (const [name, T] of m) {
      const f = T[0], age = (t1 - f) / D, two = T.filter(t => t < f + 14 * D), wk = new Array(weeks).fill(0); for (const t of T) wk[Math.min(weeks - 1, Math.floor((t - t0) / (7 * D)))]++;
      const late = T.filter(t => t >= f + 150 * D && t < f + 210 * D).length, recent = T.filter(t => t > t1 - 60 * D).length, days = new Set(two.map(t => Math.floor((t - f) / D))).size;
      const kind = age < 210 ? 'new' : late >= 3 || recent >= 3 ? 'stuck' : 'phase';
      out.set(name, { name, kind, first: f, last: T[T.length - 1], plays: sum.get(name), days, old: f - t0 < 90 * D, odds: two.length >= 5 && f - t0 >= 90 * D ? ODDS.find(o => days <= o[0])[1] : null, wk });
    }
    return { map: out, enough: (t1 - t0) / D >= 210 };
  }
  // Made-up listener with known sleep times. The artists and songs are real; the listening is invented. opt: tap = taps per hour, noise = share of nights on a rain track.
  function sample(seed = 1, opt = {}) {
    let z = seed * 9301 + 7; const r = () => { z = z + 0x6D2B79F5 | 0; let t = Math.imul(z ^ z >>> 15, 1 | z); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; };
    const tap = opt.tap ?? 5, noise = opt.noise ?? (opt.eras ? 0 : .35), days = opt.days ?? (opt.eras ? 365 : 330);
    const A = [['SZA', opt.eras ? 12 : 9], ['Frank Ocean', 8], ['Tame Impala', 7], ['Kendrick Lamar', 6.5], ['Fleetwood Mac', 6], ['Bruno Mars', 4], ['Phoebe Bridgers', 3], ['Beyoncé', 2.5], ['Tems', 2]], tot = A.reduce((s, a) => s + a[1], 0);
    const SONGS = {
      'SZA': ['Kill Bill', 'Snooze', 'Good Days', 'Saturn', 'The Weekend', 'Nobody Gets Me'],
      'Frank Ocean': ['Pink + White', 'Nights', 'Ivy', 'Thinkin Bout You', 'Self Control', 'Lost'],
      'Tame Impala': ['The Less I Know the Better', 'Let It Happen', 'Borderline', 'Eventually', 'Feels Like We Only Go Backwards'],
      'Kendrick Lamar': ['Not Like Us', 'HUMBLE.', 'Money Trees', 'Alright', 'LOVE.'],
      'Fleetwood Mac': ['Dreams', 'The Chain', 'Everywhere', 'Landslide', 'Go Your Own Way', 'Gypsy'],
      'Bruno Mars': ['Talking to the Moon', 'When I Was Your Man', 'Just the Way You Are', 'Versace on the Floor', 'Locked Out of Heaven', 'It Will Rain'],
      'Phoebe Bridgers': ['Motion Sickness', 'Kyoto', 'Moon Song', 'Garden Song', 'I Know the End'],
      'Beyoncé': ['Halo', 'CUFF IT', 'Formation', 'Love On Top', 'Crazy in Love'],
      'Tems': ['Free Mind', 'Love Me JeJe', 'Me & U', 'Higher'],
      'Olivia Dean': ['Man I Need', 'Nice to Each Other', 'Dive', 'So Easy (To Fall in Love)', 'The Hardest Part'],
      'Chappell Roan': ['Pink Pony Club', 'Good Luck, Babe!', 'HOT TO GO!', 'Red Wine Supernova', 'Casual'],
      'Doechii': ['Anxiety', 'DENIAL IS A RIVER', 'NISSAN ALTIMA']
    };
    // eras: sized to real listeners in the Last.fm 1K data: about 6,900 plays (the median is about 6,500), about 9% of them
    // overnight (the heaviest overnight listeners average about 10%), and one phase in the top five.
    const real = !!opt.eras, E = real ? [['Olivia Dean', 60, 145, 105], ['Chappell Roan', 326, 365, 14], ['Doechii', 350, 351.2, 400]] : [];
    let today = 0; const pick = () => { const on = E.filter(e => today >= e[1] && today < e[2]), extra = on.reduce((s, e) => s + e[3], 0); let x = r() * (tot + extra); for (const e of on) if ((x -= e[3]) < 0) return e[0]; for (const a of A) if ((x -= a[1]) < 0) return a[0]; return A[0][0]; };
    const song = a => { const L = SONGS[a]; return L[Math.floor(r() ** 1.8 * 12) % L.length]; };
    const out = [], base = Date.UTC(2026, 0, 5);
    const session = (t, len, rate, who, onset = Infinity) => {
      let el = 0, tapped = true;
      while (el < len) {
        const artist = typeof who === 'function' ? who() : who, rain = artist === 'Rain Sounds', full = rain ? 180e3 : (150 + r() * 130) * 1e3, asleep = el / H > onset;
        const hit = !asleep && r() < 1 - Math.exp(-rate * full / H), ms = hit ? full * r() : full; el += ms;
        const end = el >= len;
        out.push({ end: t + el, ms, artist, track: rain ? 'Rain on a Tent' : song(artist), rs: tapped ? 'clickrow' : 'trackdone', re: hit ? 'fwdbtn' : end && !asleep ? 'endplay' : 'trackdone', skip: hit, asleep });
        tapped = hit; el += hit ? 2e3 : 200;
      }
    };
    for (let d = 0; d < days; d++) {
      today = d; const day = base + d * 24 * H, you = tap * (.6 + r() * .8);
      if (r() < (real ? .54 : .8)) session(day + (8 + r() * 2) * H, (.3 + r() * .7) * H, you, pick);
      if (r() < (real ? .36 : .55)) session(day + (13 + r() * 5) * H, (.5 + r() * 1.5) * H, you, pick);
      const x = r();
      if (x < (real ? .016 : .4)) { const a = r() < noise ? 'Rain Sounds' : r() < .75 ? 'Bruno Mars' : pick(), on = .15 + r() * .75; session(day + (22.3 + r() * 1.6) * H, (on + (r() < .3 ? 1 + r() * 1.5 : 4 + r() * 3.5)) * H, you, a, on); }
      else if (x < (real ? .06 : .55)) session(day + (21 + r() * 1.5) * H, (1.5 + r() * 2) * H, you * .45, pick); // late studying, awake
    }
    return out;
  }
  const api = { ODDS, parse, run, tally, phases, sample, inWindow };
  if (typeof module !== 'undefined') module.exports = api; else root.Sheep = api;
})(typeof self !== 'undefined' ? self : this);
