/* Pure logic: progress, spaced repetition, merge, sync. No DOM here. */
(function (g) {
  const DAY = 86400000;
  // Exam is days away, so intervals are short.
  const GAPS = [0, 10 * 60000, DAY * 0.7, DAY * 1.7, DAY * 3];

  const empty = () => ({ v: 1, items: {}, days: {}, done: {}, essays: {}, exams: {}, run: null, last: null });

  function dateKey(d) {
    const p = n => String(n).padStart(2, "0");
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  function answer(S, id, ok, now) {
    const it = S.items[id] || { b: 0, r: 0, w: 0 };
    const b = ok ? Math.min(it.b + 1, 4) : 0;
    S.items[id] = { b, r: it.r + (ok ? 1 : 0), w: it.w + (ok ? 0 : 1), ok: ok ? 1 : 0, due: now + GAPS[b], t: now };
    S.days[dateKey(new Date(now))] = now;
  }

  const isWeak = it => !!it && (!it.ok || it.b < 2) && it.w > 0;

  // Order: missed and due, then new, then other due, then the rest by due time.
  function pick(S, ids, n, now, rnd = Math.random) {
    const rank = id => {
      const it = S.items[id];
      if (!it) return 1;
      if (it.due <= now) return it.ok ? 2 : 0;
      return 3;
    };
    return ids.map(id => ({ id, r: rank(id), d: S.items[id] ? S.items[id].due : 0, x: rnd() }))
      .sort((a, b) => a.r - b.r || (a.r === 3 ? a.d - b.d : 0) || a.x - b.x)
      .slice(0, n).map(o => o.id);
  }

  function newest(a, b) {
    if (!a) return b || null;
    if (!b) return a;
    return (b.t || 0) > (a.t || 0) ? b : a;
  }

  // A reset must survive sync: drop whatever the other side has from before it.
  function since(S, at) {
    if ((S.reset || 0) >= at) return S;
    const out = empty();
    for (const key of ["items", "essays", "exams"])
      for (const [id, v] of Object.entries(S[key])) if ((v.t || 0) > at) out[key][id] = v;
    for (const key of ["days", "done"])
      for (const [id, v] of Object.entries(S[key])) if (v > at) out[key][id] = v; // best scores are small numbers, so they go too
    for (const key of ["run", "last"]) if (S[key] && S[key].t > at) out[key] = S[key];
    return out;
  }

  // Per item, the newest change wins. Neither input is modified.
  function merge(a, b) {
    const out = empty();
    a = Object.assign(empty(), a); b = Object.assign(empty(), b);
    const at = Math.max(a.reset || 0, b.reset || 0);
    if (at) { a = since(a, at); b = since(b, at); out.reset = at; }
    for (const key of ["items", "essays", "exams"]) {
      for (const id of new Set([...Object.keys(a[key]), ...Object.keys(b[key])]))
        out[key][id] = newest(a[key][id], b[key][id]);
    }
    for (const key of ["days", "done"]) {
      for (const id of new Set([...Object.keys(a[key]), ...Object.keys(b[key])]))
        out[key][id] = Math.max(a[key][id] || 0, b[key][id] || 0);
    }
    out.run = newest(a.run, b.run);
    out.last = newest(a.last, b.last);
    return out;
  }

  // Consecutive study days; Friday and Saturday never break the streak.
  function streak(S, now) {
    const d = new Date(now);
    let n = 0;
    if (!S.days[dateKey(d)]) d.setDate(d.getDate() - 1);
    for (let i = 0; i < 400; i++, d.setDate(d.getDate() - 1)) {
      if (S.days[dateKey(d)]) n++;
      else if (d.getDay() !== 5 && d.getDay() !== 6) break;
    }
    return n;
  }

  // Game scores are derived from progress, so they sync with no extra data.
  const xp = S => Object.values(S.items).reduce((n, it) => n + it.r * 10 + it.w * 2, 0);
  const level = points => {
    const n = Math.floor(Math.sqrt(points / 60)) + 1, from = 60 * (n - 1) ** 2, to = 60 * n ** 2;
    return { n, into: points - from, need: to - from };
  };

  const GIST_FILE = "hebrew-study-progress.json";

  async function gh(fetchFn, token, path, opts = {}) {
    const res = await fetchFn("https://api.github.com" + path, Object.assign({
      cache: "no-store",
      headers: { Authorization: "Bearer " + token, Accept: "application/vnd.github+json" }
    }, opts));
    if (!res.ok) { const e = new Error("GitHub " + res.status); e.status = res.status; throw e; }
    return res.json();
  }

  // getState/setState are called around the network so answers given during a sync are kept.
  async function sync({ fetchFn, token, gistId, getState, setState }) {
    let remote = null;
    if (!gistId) {
      for (let page = 1; page <= 5 && !gistId; page++) {
        const list = await gh(fetchFn, token, `/gists?per_page=100&page=${page}`);
        const hit = list.find(x => x.files && x.files[GIST_FILE]);
        if (hit) gistId = hit.id;
        if (list.length < 100) break;
      }
    }
    if (gistId) {
      const gist = await gh(fetchFn, token, "/gists/" + gistId);
      const f = gist.files[GIST_FILE];
      if (f) {
        const text = f.truncated ? await (await fetchFn(f.raw_url)).text() : f.content;
        remote = JSON.parse(text);
      }
    }
    if (remote) setState(merge(getState(), remote));
    const body = { files: { [GIST_FILE]: { content: JSON.stringify(getState()) } } };
    if (gistId) await gh(fetchFn, token, "/gists/" + gistId, { method: "PATCH", body: JSON.stringify(body) });
    else {
      body.description = "Hebrew study progress"; body.public = false;
      gistId = (await gh(fetchFn, token, "/gists", { method: "POST", body: JSON.stringify(body) })).id;
    }
    return gistId;
  }

  g.Core = { empty, dateKey, answer, isWeak, pick, merge, streak, xp, level, sync, GIST_FILE };
})(typeof window !== "undefined" ? window : globalThis);
