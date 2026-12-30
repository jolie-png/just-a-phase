// Checks the filter on made-up listeners whose sleep times are known, against a one-line rule.
const S = require('./filter.js');
const score = (P, c) => { let tp = 0, fp = 0, fn = 0, tn = 0; P.forEach((p, i) => { if (p.ms < 30e3) return; const a = c(i) < .5; if (p.asleep) a ? tp++ : fn++; else a ? fp++ : tn++; }); return { caught: tp / (tp + fn), wronglyCut: fp / (fp + tn) }; };
const avg = a => Object.fromEntries(Object.keys(a[0]).map(k => [k, +(a.reduce((s, x) => s + x[k], 0) / a.length * 100).toFixed(1)]));
for (const [name, tap] of [['taps often (10/h)', 10], ['typical (5/h)', 5], ['rarely taps (1.5/h)', 1.5]]) {
  const F = [], R = [], err = [];
  for (let s = 1; s <= 40; s++) {
    const res = S.run(S.sample(s, { tap }));
    F.push(score(res.P, i => res.credit[i]));
    let lastTouch = 0; const cut = res.P.map((p, i) => { if (res.touch[i]) lastTouch = res.start[i]; const h = res.hour(p.end); return (h >= 23 || h < 8) && res.start[i] - lastTouch > 45 * 60e3 ? 0 : 1; });
    R.push(score(res.P, i => cut[i]));
    res.nights.forEach(n => { const k = res.P.slice(n.s, n.e).findIndex(p => p.asleep); if (k >= 0) err.push(Math.abs(res.start[n.s + k] - res.start[n.s + n.guess]) / 60e3); });
  }
  err.sort((a, b) => a - b);
  console.log(name, '| filter', JSON.stringify(avg(F)), '| rule: no taps 45 min, 11pm-8am', JSON.stringify(avg(R)), '| bedtime off by median', err[err.length >> 1].toFixed(0), 'min, 90%', err[Math.floor(err.length * .9)].toFixed(0));
}
const res = S.run(S.sample(1)), t = S.tally(res, 'artist');
console.log('sample', t.all, Math.round(t.all - t.kept), 'rate', res.rate.toFixed(1), 'nights', res.nights.length, 'true asleep', res.P.filter(p => p.asleep && p.ms >= 30e3).length);
for (const k of ['all', 'kept']) console.log(k, t.rows.sort((a, b) => b[k] - a[k]).slice(0, 6).map(r => r.name + ' ' + Math.round(r[k])).join(', '));
