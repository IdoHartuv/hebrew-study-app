/* UI. All text goes in through text nodes, never innerHTML. */
(function () {
  const C_KEY = "hs.content", S_KEY = "hs.progress", T_KEY = "hs.token", G_KEY = "hs.gist";
  const $app = document.getElementById("app");
  const store = {
    get: k => { try { return localStorage.getItem(k); } catch { return null; } },
    set: (k, v) => { try { localStorage.setItem(k, v); return true; } catch { toast("השמירה במכשיר נכשלה"); return false; } },
    del: k => { try { localStorage.removeItem(k); } catch {} }
  };
  const parse = s => { try { return JSON.parse(s); } catch { return null; } };

  let C = window.CONTENT || parse(store.get(C_KEY));
  let S = Object.assign(Core.empty(), parse(store.get(S_KEY)));
  let ticker = null;

  function h(tag, attrs, ...kids) {
    const el = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (v === null || v === undefined || v === false) continue;
      if (k.startsWith("on")) el.addEventListener(k.slice(2), v);
      else if (k === "class") el.className = v;
      else el.setAttribute(k, v === true ? "" : v);
    }
    for (const kid of kids.flat(Infinity)) if (kid !== null && kid !== undefined && kid !== false) el.append(kid);
    return el;
  }
  const btn = (label, onclick, cls) => h("button", { class: cls, onclick, type: "button" }, label);
  const link = (label, to, cls) => h("a", { class: cls || "btn", href: "#" + to }, label);
  const card = (...k) => h("section", { class: "card" }, ...k);
  const shuffle = a => { a = a.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.random() * (i + 1) | 0; [a[i], a[j]] = [a[j], a[i]]; } return a; };

  function toast(msg) {
    const t = h("div", { class: "toast", role: "status" }, msg);
    document.body.append(t); setTimeout(() => t.remove(), 3000);
  }

  function save() { store.set(S_KEY, JSON.stringify(S)); scheduleSync(); }
  function record(id, ok) {
    const before = Core.level(Core.xp(S)).n;
    Core.answer(S, id, ok, Date.now()); save();
    const after = Core.level(Core.xp(S)).n;
    if (after > before) { toast(`🎉 עלית לדרגה ${after}: ${rank(after)}`); confetti(); sound("win"); }
  }

  /* ---------- effects ---------- */
  const M_KEY = "hs.mute", GOAL = 50;
  const RANKS = ["טירון", "לומד", "בקיא", "חריף", "תלמיד חכם", "בלשן", "איש אשכולות", "מלך הניבים"];
  const rank = n => RANKS[Math.min(n, RANKS.length) - 1];
  const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
  const TUNES = { good: [660, 880], bad: [220, 165], win: [523, 659, 784, 1047], flip: [420] };
  let audio = null;
  function sound(name) {
    if (name !== "flip" && navigator.vibrate && navigator.userActivation && navigator.userActivation.hasBeenActive)
      navigator.vibrate(name === "bad" ? [60, 40, 60] : 25);
    if (store.get(M_KEY)) return;
    try {
      audio = audio || new AudioContext();
      TUNES[name].forEach((f, k) => {
        const o = audio.createOscillator(), g = audio.createGain(), at = audio.currentTime + k * 0.09;
        o.type = "triangle"; o.frequency.value = f;
        g.gain.setValueAtTime(0.12, at); g.gain.exponentialRampToValueAtTime(0.001, at + 0.16);
        o.connect(g).connect(audio.destination); o.start(at); o.stop(at + 0.17);
      });
    } catch {}
  }
  function confetti() {
    if (calm()) return;
    const colors = ["#ff6b6b", "#ffd93d", "#6bcb77", "#4d96ff", "#c77dff"];
    const box = h("div", { class: "confetti", "aria-hidden": "true" });
    for (let i = 0; i < 70; i++) {
      const p = h("i");
      p.style.cssText = `left:${Math.random() * 100}%;background:${colors[i % 5]};animation-delay:${Math.random() * 0.4}s;animation-duration:${1.2 + Math.random()}s`;
      box.append(p);
    }
    document.body.append(box); setTimeout(() => box.remove(), 2800);
  }
  function floatText(text) {
    const f = h("div", { class: "float", dir: "auto", "aria-hidden": "true" }, text);
    document.body.append(f); setTimeout(() => f.remove(), 900);
  }
  const meter = frac => { const i = h("i"); i.style.width = Math.round(Math.min(1, frac) * 100) + "%"; return h("div", { class: "meter" }, i); };
  // Best scores live in S.done, which sync merges by taking the higher number.
  const best = key => S.done["best_" + key] || 0;
  function setBest(key, score) {
    if (score <= best(key)) return false;
    S.done["best_" + key] = score; save(); return true;
  }
  const mute = document.getElementById("mute");
  const showMute = () => mute.textContent = store.get(M_KEY) ? "🔇" : "🔊";
  mute.addEventListener("click", () => { store.get(M_KEY) ? store.del(M_KEY) : store.set(M_KEY, "1"); showMute(); sound("good"); });
  showMute();
  // Number keys pick an answer, Enter or space moves on.
  document.addEventListener("keydown", ev => {
    if (ev.target.closest("textarea,input") || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    const opts = $app.querySelectorAll("button.opt");
    const choices = $app.querySelectorAll(".question:not([hidden]) input");
    if (/^[1-9]$/.test(ev.key) && (opts[ev.key - 1] || choices[ev.key - 1])) (opts[ev.key - 1] || choices[ev.key - 1]).click();
    else if (ev.key === "ArrowRight") $app.querySelector(".row > button.good")?.click();
    else if (ev.key === "ArrowLeft") $app.querySelector(".row > button.bad")?.click();
  });
  function markDone(key) { if (key) { S.done[key] = Date.now(); S.days[Core.dateKey(new Date())] = Date.now(); save(); } }

  /* ---------- sync ---------- */
  let syncTimer = null, syncing = false, again = false, syncState = "";
  function scheduleSync(ms = 15000) {
    if (!store.get(T_KEY)) return;
    clearTimeout(syncTimer); syncTimer = setTimeout(doSync, ms);
  }
  async function doSync() {
    const token = store.get(T_KEY);
    if (!token) return;
    if (!navigator.onLine) { setSync("לא מקוון: יסתנכרן כשיהיה חיבור"); return; }
    if (syncing) { again = true; return; }
    syncing = true;
    const before = JSON.stringify(S);
    try {
      const run = () => Core.sync({
        fetchFn: (u, o) => fetch(u, o), token, gistId: store.get(G_KEY),
        getState: () => S, setState: n => { S = n; store.set(S_KEY, JSON.stringify(S)); }
      });
      let id;
      try { id = await run(); }
      catch (e) { if (e.status !== 404) throw e; store.del(G_KEY); id = await run(); }
      store.set(G_KEY, id);
      setSync("סונכרן " + new Date().toLocaleTimeString("he-IL", { hour: "2-digit", minute: "2-digit" }));
      const r = route()[0];
      if (JSON.stringify(S) !== before && (r === "" || r === "settings") && !document.querySelector("input:focus")) render();
    } catch (e) {
      setSync(e.status === 401 || e.status === 403 ? "הסנכרון נכשל: בדקו את הטוקן" : "הסנכרון נכשל, ננסה שוב");
    } finally {
      syncing = false;
      if (again) { again = false; scheduleSync(1000); }
    }
  }
  function setSync(s) { syncState = s; const el = document.getElementById("syncState"); if (el) el.textContent = s; }
  addEventListener("online", () => scheduleSync(500));
  document.addEventListener("visibilitychange", () => { if (store.get(T_KEY)) doSync(); });

  /* ---------- schedule and readiness ---------- */
  const DAYS = [
    { date: "2026-12-06", name: "יום א' 6.12", tasks: [["diag", "מבחן אבחון (חלק א)", "exam/diag"], ["id1", "ניבים 1–40", "idioms/1"], ["spell", "כתיב חסר ניקוד", "drill/spelling"]] },
    { date: "2026-12-07", name: "יום ב' 7.12", tasks: [["id2", "ניבים 41–80", "idioms/2"], ["num", "שם המספר והתאם", "drill/numbers"]] },
    { date: "2026-12-08", name: "יום ג' 8.12", tasks: [["id3", "ניבים 81–115", "idioms/3"], ["err", "שיבושים ומילות יחס", "drill/errors"], ["essay1", "חיבור 1", "essay/1"]] },
    { date: "2026-12-09", name: "יום ד' 9.12", tasks: [["id4", "ניבים 116–149", "idioms/4"], ["punct", "פיסוק", "drill/punct"], ["essay2", "חיבור 2", "essay/2"]] },
    { date: "2026-12-10", name: "יום ה' 10.12", tasks: [["weak", "נקודות חלשות", "weak"], ["mock", "מבחן מסכם בזמן אמת", "exam/mock"]] }
  ];
  const RANGES = { 1: [1, 40], 2: [41, 80], 3: [81, 115], 4: [116, 149], all: [1, 149] };
  const TOPICS = { spelling: "כתיב", numbers: "שם המספר", errors: "שיבושים", punct: "פיסוק" };
  const rangeIdioms = r => { const [a, b] = RANGES[r] || RANGES.all; return C.idioms.filter(i => i.n >= a && i.n <= b); };
  const idiomId = i => "id:" + i.n;

  function taskDone(id) {
    if (/^id\d$/.test(id)) return rangeIdioms(id.slice(2)).every(i => S.items[idiomId(i)]);
    return !!S.done[id];
  }
  function mastery(ids) {
    return ids.length ? ids.filter(id => S.items[id] && S.items[id].ok && S.items[id].b >= 1).length / ids.length : 0;
  }
  const bar = (label, frac, note) => h("div", { class: "ready" },
    h("span", null, label), h("progress", { max: 100, value: Math.round(frac * 100) }), h("small", null, note || Math.round(frac * 100) + "%"));

  /* ---------- pages ---------- */
  function home() {
    const now = Date.now(), today = Core.dateKey(new Date());
    const day = DAYS.find(d => d.date >= today) || DAYS[DAYS.length - 1];
    const left = Math.max(0, Math.round((new Date("2026-12-13") - new Date(today)) / 86400000));
    const exams = Object.values(S.exams).sort((a, b) => b.t - a.t);
    const essays = ["1", "2"].filter(k => S.done["essay" + k]).length;
    const points = Core.xp(S), lv = Core.level(points);
    const todayCount = Object.values(S.items).filter(it => Core.dateKey(new Date(it.t)) === today).length;
    const next = day.tasks.find(([id]) => !taskDone(id));
    const path = d => h("ol", { class: "path" }, d.tasks.map(([id, label, to]) => {
      const done = taskDone(id), here = next && d === day && id === next[0];
      return h("li", { class: done ? "done" : here ? "here" : "" },
        h("a", { href: "#" + to }, h("span", { class: "node" }, done ? "✔" : here ? "▶" : "●"), h("span", null, label)));
    }));
    const resume = S.last && S.last.route && S.last.route !== "";
    const items = Object.values(S.items), right = items.reduce((n, it) => n + it.r, 0);
    const badges = [
      ["👣", "צעד ראשון", items.length > 0], ["💯", "100 תשובות נכונות", right >= 100],
      ["🔥", "3 ימים ברצף", Core.streak(S, now) >= 3], ["📚", "40 ניבים ראשונים", taskDone("id1")],
      ["🦉", "כל 149 הניבים", [1, 2, 3, 4].every(k => taskDone("id" + k))], ["⚡", "15 בסבב בזק", best("blitz") >= 15],
      ["❤", "20 בהישרדות", best("survival") >= 20], ["✍", "שני חיבורים", essays === 2],
      ["🏆", "33 מ־50 בחלק א", exams.some(x => x.score >= 33)]
    ];
    const game = (icon, name, note, to) => h("a", { class: "game", href: "#" + to }, h("span", null, icon), h("b", null, name), h("small", null, note));
    return [
      h("div", { class: "level" },
        h("div", { class: "row" }, h("b", null, `דרגה ${lv.n} · ${rank(lv.n)}`), h("small", null, `${points} נק'`)),
        meter(lv.into / lv.need), h("small", null, `עוד ${lv.need - lv.into} נק' לדרגה הבאה`)),
      h("div", { class: "hero" },
        h("div", null, h("b", null, left), h("small", null, "ימים לבחינה")),
        h("div", null, h("b", null, Core.streak(S, now) + " 🔥"), h("small", null, "ימים ברצף")),
        h("div", null, h("b", null, `${Math.min(todayCount, GOAL)}/${GOAL}`), h("small", null, todayCount >= GOAL ? "היעד היומי הושג 🎯" : "יעד היום"))),
      resume && link("▶ להמשיך מהמקום שבו עצרת", S.last.route, "btn primary wide"),
      card(h("h2", null, (day.date === today ? "המשימה של היום · " : "המשימה הבאה · ") + day.name), path(day)),
      h("div", { class: "games" },
        game("⚡", "בזק", best("blitz") ? `שיא: ${best("blitz")}` : "60 שניות", "blitz"),
        game("❤", "הישרדות", best("survival") ? `שיא: ${best("survival")}` : "3 חיים", "survival"),
        game("🧩", "התאמה", best("match") ? `שיא: ${best("match")}` : "נגד השעון", "match/all"),
        game("🃏", "כרטיסיות", "החליקו", "cards/all")),
      card(h("h2", null, `ההישגים שלי · ${badges.filter(b => b[2]).length}/${badges.length}`),
        h("div", { class: "badges" }, badges.map(([icon, name, got]) => h("div", { class: got ? "got" : "" }, h("span", null, icon), h("small", null, name))))),
      card(h("h2", null, "מוכנות לפי נושא"),
        bar("ניבים", mastery(C.idioms.map(idiomId))),
        Object.entries(TOPICS).map(([k, name]) => bar(name + (k === "errors" ? " (חומר חסר)" : ""), mastery(C[k].map(x => x.id)))),
        bar("חיבור", essays / 2, essays + " מתוך 2"),
        exams[0] && h("p", null, `חלק א במבחן האחרון: ${exams[0].score} מתוך 50`)),
      card(h("h2", null, "תרגול חופשי"), h("div", { class: "grid" },
        link("ניבים", "idioms/all"), Object.entries(TOPICS).map(([k, n]) => link(n, "drill/" + k)),
        link("חיבור", "essay/free"), link("נקודות חלשות", "weak"), link("אבחון", "exam/diag"), link("מבחן מסכם", "exam/mock"))),
      card(h("h2", null, "כל הימים"), DAYS.map(d => h("details", null, h("summary", null, d.name), path(d)))),
      link("⚠ מה הערכה לא מכסה", "gaps", "btn wide")
    ];
  }

  function gaps() {
    return [h("h1", null, "מה הערכה לא מכסה"), card(h("ul", null, C.missing.map(m => h("li", null, m)))), link("לדף הבית", "")];
  }

  function idiomsMenu(r) {
    const list = rangeIdioms(r);
    return [
      h("h1", null, r === "all" ? "כל הניבים" : `ניבים ${RANGES[r][0]}–${RANGES[r][1]}`),
      h("div", { class: "chips" }, ["1", "2", "3", "4", "all"].map(k =>
        link(k === "all" ? "הכול" : RANGES[k].join("–"), "idioms/" + k, "chip" + (k === r ? " on" : "")))),
      bar("שליטה", mastery(list.map(idiomId))),
      h("div", { class: "grid" },
        link("🃏 כרטיסיות", "cards/" + r), link("🧩 משחק התאמה", "match/" + r),
        link("❓ מה הפירוש?", "quiz/" + r), link("✍ הצורה הנכונה", "forms/" + r)),
      card(h("details", null, h("summary", null, "הרשימה המלאה"), list.map(i => h("p", null, h("b", null, `${i.n}. ${i.t}`), " – ", i.m, " ", sourceTag(i)))))
    ];
  }

  const sourceTag = i => h("small", { class: "src" },
    `[${i.src === "nivon" ? "ניבון" : "נכתב בידי Claude, לא מקור אוניברסיטאי"}${i.unsure ? " · לא ודאי" : ""} · הניב: דפי ההדרכה עמ' ${i.page}]`);

  function cards(r) {
    const list = rangeIdioms(r), byId = Object.fromEntries(list.map(i => [idiomId(i), i]));
    let queue = Core.pick(S, Object.keys(byId), list.length, Date.now()), seen = 0;
    const box = h("div");
    const missed = {};
    function show(flipped) {
      box.replaceChildren();
      if (!queue.length) { confetti(); sound("win"); box.append(card(h("h2", null, "כל הכבוד! 🎉"), h("p", null, `עברת על ${list.length} ניבים.`), link("חזרה", "idioms/" + r))); return; }
      const i = byId[queue[0]];
      const next = ok => {
        const id = queue.shift(); record(id, ok); seen++; sound(ok ? "good" : "bad"); if (ok) floatText("+10");
        // A missed card comes back a few cards later, at most twice.
        if (!ok && (missed[id] = (missed[id] || 0) + 1) <= 2) queue.splice(Math.min(4, queue.length), 0, id);
        show(false);
      };
      let from = null, swiped = false;
      const flash = h("button", { class: "flash" + (flipped ? " back" : ""), type: "button",
        onclick: () => { if (swiped) { swiped = false; return; } sound("flip"); show(!flipped); },
        onpointerdown: ev => { from = ev.clientX; swiped = false; },
        onpointermove: ev => { if (from !== null && flipped) flash.style.transform = `translateX(${ev.clientX - from}px) rotate(${(ev.clientX - from) / 25}deg)`; },
        onpointercancel: () => { from = null; flash.style.transform = ""; },
        onpointerup: ev => {
          const dx = from === null ? 0 : ev.clientX - from;
          from = null; flash.style.transform = "";
          if (flipped && Math.abs(dx) > 80) { swiped = true; next(dx > 0); }
        } },
          h("small", null, "#" + i.n), h("strong", null, i.t),
          flipped ? [h("span", null, i.m), i.niv && h("small", { class: "niv" }, "ניבון: " + i.niv), sourceTag(i)] : h("small", null, "הקישו לגילוי הפירוש"));
      box.append(
        h("p", { class: "muted" }, `נשארו ${queue.length} · נענו ${seen}`), meter(seen / (seen + queue.length)), flash,
        flipped ? h("small", { class: "muted" }, "אפשר להחליק: ימינה ידעתי, שמאלה לא") : "",
        flipped ? h("div", { class: "row" }, btn("✖ לא ידעתי", () => next(false), "bad"), btn("✔ ידעתי", () => next(true), "good")) : null);
    }
    show(false);
    return [h("h1", null, "כרטיסיות"), box];
  }

  function match(r) {
    const list = rangeIdioms(r), byId = Object.fromEntries(list.map(i => [idiomId(i), i]));
    const set = Core.pick(S, Object.keys(byId), 6, Date.now()).map(id => byId[id]);
    let sel = null, left = set.length, errs = 0;
    const began = Date.now(), time = h("b", { class: "clock" }, "0 שנ'");
    const secs = () => Math.round((Date.now() - began) / 1000);
    ticker = setInterval(() => time.textContent = secs() + " שנ'", 500);
    const wrong = new Set(), info = h("p", { class: "muted" }, "התאימו כל ניב לפירושו. מהר ובלי טעויות = יותר נקודות");
    const tile = (i, side) => {
      const el = btn(side === "t" ? i.t : i.m, () => {
        if (!sel || sel.side === side) { if (sel) sel.el.classList.remove("sel"); sel = { i, side, el }; el.classList.add("sel"); return; }
        const other = sel; sel = null; other.el.classList.remove("sel");
        if (other.i.n === i.n) {
          el.disabled = other.el.disabled = true; el.classList.add("good"); other.el.classList.add("good");
          sound("good"); record(idiomId(i), !wrong.has(i.n));
          if (--left === 0) {
            clearInterval(ticker);
            const score = Math.max(10, 200 - secs() * 2 - errs * 15), record_ = setBest("match", score);
            confetti(); sound("win");
            info.replaceChildren(`סיימתם! ${score} נק' · ${secs()} שנ' · טעויות: ${errs}${record_ ? " · שיא חדש! 🏅" : ""} `, btn("סיבוב נוסף", render), " ", link("חזרה", "idioms/" + r));
          }
        } else {
          sound("bad"); errs++; wrong.add(i.n); wrong.add(other.i.n);
          for (const e of [el, other.el]) { e.classList.add("bad"); setTimeout(() => e.classList.remove("bad"), 600); }
        }
      }, "tile");
      return el;
    };
    return [h("h1", null, "משחק התאמה"), time, info, h("div", { class: "match" },
      h("div", null, shuffle(set).map(i => tile(i, "t"))), h("div", null, shuffle(set).map(i => tile(i, "m"))))];
  }

  /* One question at a time. q: {id, prompt, img, options, answer (text), explain, ref} */
  function quiz(title, questions, back, onDone, extra) {
    let n = 0, right = 0, combo = 0;
    const missed = [], box = h("div");
    function show() {
      box.replaceChildren();
      if (n >= questions.length) {
        if (onDone) onDone();
        const frac = right / questions.length;
        if (frac >= 0.8) { confetti(); sound("win"); }
        box.append(card(h("div", { class: "stars" }, frac === 1 ? "⭐⭐⭐" : frac >= 0.8 ? "⭐⭐" : frac >= 0.5 ? "⭐" : "💪"),
          h("h2", null, `${right} מתוך ${questions.length}`), h("p", null, !missed.length ? "מושלם! 🌟" : "בואו נתקן את הטעויות כל עוד הן טריות."),
          missed.length > 0 && btn(`🔁 לתקן ${missed.length} טעויות`, () => { questions = shuffle(missed.splice(0)); n = right = combo = 0; onDone = null; show(); }, "primary wide"),
          h("div", { class: "row" }, btn("סבב נוסף", render), link("חזרה", back))));
        return;
      }
      const q = questions[n], after = h("div");
      const opts = shuffle(q.options).map(o => btn(o, ev => {
        const ok = o === q.answer, picked = ev.currentTarget;
        if (ok) { right++; combo++; } else { combo = 0; missed.push(q); }
        sound(ok ? "good" : "bad");
        record(q.id, ok);
        if (ok) floatText(combo > 2 ? `🔥 ${combo} ברצף! +10` : "+10");
        for (const b of opts) { b.disabled = true; if (b.textContent === q.answer) b.classList.add("good"); }
        if (!ok) picked.classList.add("bad");
        after.append(h("div", { class: "explain" }, h("b", null, ok ? "נכון! " : "לא בדיוק. "), q.explain || "", h("small", { class: "src" }, q.ref)),
          btn(n + 1 < questions.length ? "לשאלה הבאה" : "לסיכום", () => { n++; show(); }, "primary wide"));
        after.querySelector("button").focus({ preventScroll: true });
      }, "opt"));
      box.append(h("p", { class: "muted" }, `שאלה ${n + 1} מתוך ${questions.length}` + (combo > 1 ? ` · 🔥 ${combo}` : "")),
        meter(n / questions.length), card(h("p", { class: "prompt" }, q.prompt), opts), after);
    }
    show();
    return [h("h1", null, title), extra, box];
  }

  /* ---------- arcade: lightning round and three lives ---------- */
  function arcade(kind) {
    const blitz = kind === "blitz", title = blitz ? "⚡ בזק" : "❤ הישרדות";
    const makers = allQuestions();
    // Punctuation sentences take too long to read against a clock.
    const ids = Object.keys(makers).filter(id => !blitz || !id.startsWith("pu:"));
    const box = h("div"), status = h("div", { class: "status" });
    let queue = [], score = 0, lives = 3, end = 0, over = false;
    const paint = () => status.replaceChildren(
      h("b", null, `${score} ✔`),
      h("b", { class: "clock" }, blitz ? `⏱ ${Math.max(0, Math.ceil((end - Date.now()) / 1000))}` : "❤".repeat(lives) + "🖤".repeat(3 - lives)));
    function finish() {
      if (over) return;
      over = true; clearInterval(ticker);
      const record_ = setBest(kind, score);
      if (record_) { confetti(); sound("win"); }
      box.replaceChildren(card(h("div", { class: "stars" }, record_ ? "🏅" : "🏁"), h("h2", null, `${score} תשובות נכונות`),
        h("p", null, record_ ? "שיא חדש!" : `השיא שלך: ${best(kind)}`), h("div", { class: "row" }, btn("שוב", render, "primary"), link("לדף הבית", ""))));
      status.replaceChildren();
    }
    function ask() {
      if (over || (end && !box.isConnected)) return;
      if (!queue.length) queue = shuffle(ids);
      const q = makers[queue.pop()]();
      const opts = shuffle(q.options).map(o => btn(o, ev => {
        if (over) return;
        const ok = o === q.answer;
        sound(ok ? "good" : "bad"); record(q.id, ok);
        if (ok) { score++; floatText("+10"); } else { lives--; ev.currentTarget.classList.add("bad"); }
        for (const b of opts) { b.disabled = true; if (b.textContent === q.answer) b.classList.add("good"); }
        paint();
        setTimeout(() => { if (!box.isConnected) return; !blitz && !lives ? finish() : ask(); }, ok ? 500 : 1600);
      }, "opt"));
      box.replaceChildren(card(h("p", { class: "prompt" }, q.prompt), opts));
    }
    function start() {
      end = Date.now() + 60000;
      if (blitz) ticker = setInterval(() => { Date.now() >= end ? finish() : paint(); }, 250);
      paint(); ask();
    }
    box.append(card(h("p", null, blitz ? "כמה תשובות נכונות תספיקו ב־60 שניות?" : "שלוש טעויות והמשחק נגמר. כמה רחוק תגיעו?"),
      h("p", { class: "muted" }, `ניבים, כתיב, מספרים${blitz ? "" : ", פיסוק ושיבושים"} · שיא: ${best(kind)}`),
      btn("להתחיל", () => { start(); }, "primary wide")));
    return [h("h1", null, title), status, box];
  }

  const idiomExplain = i => `${i.t} = ${i.m}`;
  const idiomRef = i => `דפי ההדרכה עמ' ${i.page} · פירוש: ${i.src === "nivon" ? "ניבון" : "נכתב בידי Claude" + (i.unsure ? " (לא ודאי)" : "")}`;

  function meaningQuestion(i, pool) {
    const others = shuffle(pool.filter(x => x.n !== i.n && x.t.replace("לא ", "") !== i.t.replace("לא ", "") && x.m !== i.m)).slice(0, 3);
    const rev = Math.random() < 0.4;
    return {
      id: idiomId(i), prompt: rev ? `איזה ניב פירושו: ${i.m}?` : `${i.t} – מה פירוש הביטוי?`,
      answer: rev ? i.t : i.m, options: [i, ...others].map(x => rev ? x.t : x.m), explain: idiomExplain(i), ref: idiomRef(i)
    };
  }
  function formQuestion(i) {
    return { id: "form:" + i.n, prompt: "מהי הצורה הנכונה של הביטוי?", answer: i.t, options: [i.t, ...i.forms], explain: idiomExplain(i), ref: idiomRef(i) + " · המסיחים נכתבו בידי Claude" };
  }
  const drillQuestion = x => ({ id: x.id, prompt: x.q, options: [x.a, ...x.w], answer: x.a, explain: x.x, ref: x.ref });

  function idiomQuiz(r, forms) {
    let list = rangeIdioms(r);
    if (forms) list = list.filter(i => i.forms.length);
    const byId = Object.fromEntries(list.map(i => [(forms ? "form:" : "id:") + i.n, i]));
    const ids = Core.pick(S, Object.keys(byId), 10, Date.now());
    return quiz(forms ? "הצורה הנכונה" : "מה הפירוש?", ids.map(id => forms ? formQuestion(byId[id]) : meaningQuestion(byId[id], C.idioms)), "idioms/" + r);
  }

  function drill(topic) {
    const pool = C[topic], byId = Object.fromEntries(pool.map(x => [x.id, x]));
    const ids = Core.pick(S, Object.keys(byId), 12, Date.now());
    const task = { spelling: "spell", numbers: "num", errors: "err", punct: "punct" }[topic];
    const warn = topic === "errors" && card(h("p", null, h("b", null, "⚠ חומר חסר. "), C.missing[0]), h("p", null, C.missing[1]),
      h("p", null, "כאן רק מה שהמקורות הזמינים קובעים במפורש. אפשר לתרגל גם צורות ניבים:"), link("צורות ניבים", "forms/all"));
    const rules = C.sheets[topic] && link("📖 הכללים", "rules/" + topic, "chip");
    return quiz(TOPICS[topic], ids.map(id => drillQuestion(byId[id])), "", () => markDone(task), [rules, warn]);
  }

  function rules(topic) {
    return [h("h1", null, "כללים: " + TOPICS[topic]), h("p", { class: "muted" }, "תמצות של Claude מתוך המקור המצוין. הדוגמאות מהמקור."),
      topic === "spelling" && card(h("p", null, C.sheets.note)),
      C.sheets[topic].map(([t, items]) => card(h("h2", null, t), h("ul", null, items.map(x => h("li", null, x))))),
      link("לתרגול", "drill/" + topic)];
  }

  function allQuestions() {
    const m = {};
    for (const i of C.idioms) { m[idiomId(i)] = () => meaningQuestion(i, C.idioms); if (i.forms.length) m["form:" + i.n] = () => formQuestion(i); }
    for (const t of Object.keys(TOPICS)) for (const x of C[t]) m[x.id] = () => drillQuestion(x);
    return m;
  }
  function weak() {
    const m = allQuestions();
    const ids = Object.keys(S.items).filter(id => m[id] && Core.isWeak(S.items[id]));
    if (!ids.length) return [h("h1", null, "נקודות חלשות"), card(h("p", null, "אין כרגע טעויות פתוחות. תרגלו נושאים ושובו לכאן."), link("לדף הבית", ""))];
    return quiz(`נקודות חלשות (${ids.length})`, Core.pick(S, ids, 15, Date.now()).map(id => m[id]()), "", () => markDone("weak"));
  }

  /* ---------- essay ---------- */
  const clock = s => { s = Math.max(0, Math.round(s)); const hh = s / 3600 | 0, mm = (s % 3600) / 60 | 0; return `${hh}:${String(mm).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`; };

  function essayBox(id, withTimer) {
    const get = () => S.essays[id] || { topic: null, text: "", checks: [], start: null, t: 0 };
    const put = patch => { S.essays[id] = Object.assign({}, get(), patch, { t: Date.now() }); S.days[Core.dateKey(new Date())] = Date.now(); save(); };
    const e = get();
    const words = h("small", { class: "muted" });
    const count = v => words.textContent = `${v.trim() ? v.trim().split(/\s+/).length : 0} מילים`;
    const area = h("textarea", { rows: 16, placeholder: "כתבו כאן…", oninput: ev => { put({ text: ev.target.value }); count(ev.target.value); } });
    area.value = e.text; count(e.text);
    const time = h("b", { class: "clock" });
    if (withTimer) {
      const tick = () => { const s = get().start; time.textContent = s ? clock(3600 - (Date.now() - s) / 1000) : clock(3600); };
      tick(); ticker = setInterval(tick, 1000);
    }
    return [
      card(h("h2", null, "ההנחיות (מהבחינה לדוגמה, עמ' 13)"), h("p", null, C.essay.instr)),
      card(h("h2", null, "בחרו נושא אחד"), C.essay.topics.map((t, k) => h("label", { class: "pick" },
        h("input", { type: "radio", name: "topic" + id, checked: e.topic === k, onchange: () => put({ topic: k }) }), h("span", null, t)))),
      withTimer && h("div", { class: "row" }, time, btn("התחל / אפס שעון (שעה)", () => put({ start: Date.now() })), h("small", { class: "muted" }, "חלוקת הזמן היא הצעה")),
      area, words,
      card(h("h2", null, "בדיקה עצמית (לפי ההנחיות)"), C.essay.checklist.map((c, k) => h("label", { class: "pick" },
        h("input", { type: "checkbox", checked: get().checks.includes(k), onchange: ev => put({ checks: ev.target.checked ? [...get().checks, k] : get().checks.filter(x => x !== k) }) }), h("span", null, c)))),
      btn("📋 העתקה להדבקה בצ'אט לבדיקה", async () => {
        const x = get();
        const text = `בדקו את החיבור שלי למבחן הפטור.\nהנושא: ${C.essay.topics[x.topic] || "(לא נבחר)"}\n\n${x.text}`;
        try { await navigator.clipboard.writeText(text); toast("הועתק"); } catch { area.select(); toast("סמנו והעתיקו ידנית"); }
      }, "wide")
    ];
  }

  function essay(slot) {
    return [h("h1", null, slot === "free" ? "חיבור חופשי" : "חיבור " + slot),
      essayBox("essay" + slot, true),
      btn("✔ סיימתי את החיבור", () => {
        if (!(S.essays["essay" + slot] || {}).text) return toast("עוד לא כתבתם");
        markDone("essay" + slot); toast("נשמר"); location.hash = "";
      }, "primary wide")];
  }

  /* ---------- diagnostic and mock ---------- */
  function exam(kind) {
    const mock = kind === "mock";
    const run = S.run && S.run.kind === kind && !S.run.finished ? S.run : null;
    const title = mock ? "מבחן מסכם" : "מבחן אבחון";
    if (!run) {
      const past = Object.values(S.exams).filter(x => x.kind === kind).sort((a, b) => b.t - a.t);
      return [h("h1", null, title), card(
        h("p", null, mock ? "הבחינה לדוגמה במלואה: חלק א וחיבור, שעתיים." : "חלק א של הבחינה לדוגמה, בלי שעון. כך תדעו איפה אתם עומדים. בלי להציץ!"),
        mock && h("p", { class: "muted" }, "זו אותה בחינה כמו באבחון, ולכן הציון עשוי להיות גבוה מהציון בשאלות חדשות."),
        btn("להתחיל", () => { S.run = { kind, id: kind + "-" + Date.now(), ans: {}, start: Date.now(), t: Date.now(), finished: false }; save(); render(); }, "primary wide")),
        past.map(p => card(h("p", null, `${new Date(p.t).toLocaleDateString("he-IL")}: ${p.score} מתוך 50`), link("לצפייה בתשובות", "result/" + p.id)))];
    }
    const touch = () => { run.t = Date.now(); S.run = run; save(); };
    run.flags = run.flags || {};
    const time = h("b", { class: "clock" });
    if (mock) {
      const tick = () => {
        const s = 7200 - (Date.now() - run.start) / 1000;
        time.textContent = s > 0 ? "⏱ " + clock(s) : "הזמן נגמר – הגישו";
        time.classList.toggle("late", s < 600);
      };
      tick(); ticker = setInterval(tick, 1000);
    }
    const qs = C.exam.flatMap((sec, s) => sec.qs.map((q, k) => ({ sec, s, q, k, id: sec.key + k })));
    const total = qs.length, steps = total + (mock ? 1 : 0); // the mock's last step is the essay
    const answered = () => qs.filter(x => run.ans[x.id] !== undefined).length;
    let at = Math.max(0, qs.findIndex(x => run.ans[x.id] === undefined)), pending = null;
    if (mock && answered() === total) at = total;

    const count = h("span"), fill = h("div"), flag = btn("🚩 לחזור אחר כך", () => {
      const id = qs[at].id;
      run.flags[id] ? delete run.flags[id] : run.flags[id] = 1;
      touch(); paint();
    }, "chip");
    const dots = qs.map((x, n) => h("button", { type: "button", class: "dot s" + x.s, "data-q": x.id, "aria-label": `שאלה ${n + 1}`, onclick: () => go(n) }, n + 1));
    if (mock) dots.push(h("button", { type: "button", class: "dot essay", "data-q": "essay", "aria-label": "חיבור", onclick: () => go(total) }, "✍"));
    const pages = qs.map(x => h("section", { class: "card question" },
      h("div", { class: "section s" + x.s }, `${x.sec.title} · ${x.sec.weight}% · ${x.k + 1}/${x.sec.qs.length}`),
      x.sec.intro && h("p", { class: "muted" }, x.sec.intro),
      h("p", { class: "prompt" }, x.q.q || ""), x.q.img && h("img", { class: "nikud", src: x.q.img, alt: "משפט מנוקד" }),
      x.q.opts.map((o, j) => h("label", { class: "choice" },
        h("input", { type: "radio", name: x.id, checked: run.ans[x.id] === j,
          onchange: () => { run.ans[x.id] = j; touch(); sound("flip"); paint(); cheer(); } }),
        h("span", null, o)))));
    if (mock) pages.push(h("div", null, h("h2", null, "חלק ב – חיבור (50%)"), essayBox(run.id, false)));

    const prev = btn("→ הקודמת", () => go(at - 1)), next = btn("הבאה ←", () => go(at + 1), "primary");
    function paint() {
      const got = answered();
      count.textContent = `${got}/${total} נענו`;
      fill.replaceChildren(meter(got / total));
      pages.forEach((p, n) => p.hidden = n !== at);
      dots.forEach((d, n) => {
        const id = d.dataset.q;
        d.classList.toggle("on", n === at);
        d.classList.toggle("full", run.ans[id] !== undefined);
        d.classList.toggle("flagged", !!run.flags[id]);
      });
      flag.hidden = at >= total;
      flag.classList.toggle("on", at < total && !!run.flags[qs[at].id]);
      prev.disabled = at === 0;
      next.disabled = at === steps - 1;
    }
    function go(n) {
      clearTimeout(pending);
      at = Math.max(0, Math.min(steps - 1, n));
      paint();
    }
    // Encouragement at the halfway point and at the end; never says whether an answer is right.
    let seen = answered();
    function cheer() {
      const got = answered();
      if (got > seen && got === Math.ceil(total / 2)) toast("💪 חצי מהדרך!");
      if (got > seen && got === total) toast("🎯 עניתם על הכול");
      seen = got;
      clearTimeout(pending);
      const here = at;
      // Move on by itself, unless the page changed in the meantime.
      pending = setTimeout(() => { if (pages[here].isConnected && at === here) go(here + 1); }, 450);
    }
    function submit() {
      const got = answered();
      if (got < total && !confirm(`נשארו ${total - got} שאלות בלי תשובה. להגיש?`)) return;
      let score = 0;
      const by = {};
      for (const sec of C.exam) {
        const ok = sec.qs.filter((q, k) => run.ans[sec.key + k] === q.a).length;
        by[sec.key] = ok; score += sec.weight * ok / sec.qs.length;
      }
      if (score >= 33) { confetti(); sound("win"); }
      S.exams[run.id] = { id: run.id, kind, ans: run.ans, by, score: Math.round(score * 10) / 10, t: Date.now() };
      run.finished = true; touch(); markDone(mock ? "mock" : "diag");
      location.hash = "result/" + run.id;
    }
    paint();
    return [h("h1", null, title),
      h("div", { class: "examBar" }, h("div", { class: "status" }, count, mock && time), fill, h("div", { class: "dots" }, dots)),
      pages, h("div", { class: "row nav" }, prev, flag, next),
      btn("🏁 הגשה", submit, "wide")];
  }

  function result(id) {
    const r = S.exams[id];
    if (!r) return [h("p", null, "לא נמצא"), link("לדף הבית", "")];
    const frac = r.score / 50;
    const ring = h("div", { class: "ring" }, h("b", null, r.score), h("small", null, "מתוך 50"));
    ring.style.setProperty("--p", frac * 100);
    const review = C.exam.map(sec => h("div", null, h("h2", null, sec.title), sec.qs.map((q, k) => {
      const mine = r.ans[sec.key + k];
      const c = card(h("p", { class: "prompt" }, `${mine === q.a ? "✔" : "✖"} ${k + 1}. ${q.q || ""}`), q.img && h("img", { class: "nikud", src: q.img, alt: "משפט מנוקד" }),
        q.opts.map((o, j) => h("div", { class: "opt" + (j === q.a ? " good" : j === mine ? " bad" : "") }, o)),
        h("small", { class: "src" }, `תשובון: דפי ההדרכה עמ' ${q.page}`));
      if (mine === q.a) c.classList.add("right");
      return c;
    })));
    const box = h("div", null, review);
    const only = btn("להציג רק טעויות", () => {
      const on = box.classList.toggle("onlyWrong");
      only.textContent = on ? "להציג את כל השאלות" : "להציג רק טעויות";
    }, "wide");
    return [h("h1", null, "תוצאות"),
      card(h("h2", null, `חלק א: ${r.score} מתוך 50`), ring,
        h("p", { class: "verdict" }, frac >= 0.9 ? "🏆 מדהים!" : frac >= 0.66 ? "🌟 כל הכבוד, בדרך הנכונה" : frac >= 0.5 ? "💪 בסיס טוב, ממשיכים" : "🌱 נקודת התחלה. מכאן רק עולים"),
        h("p", null, `כדי לקבל 66 צריך עוד ${Math.max(0, Math.ceil(66 - r.score))} נקודות מהחיבור (מתוך 50).`),
        C.exam.map(s => {
          const f = r.by[s.key] / s.qs.length;
          return bar(s.title, f, `${r.by[s.key]}/${s.qs.length}${f === 1 ? " ⭐" : ""}`);
        }),
        r.kind === "mock" && h("p", null, "את החיבור אפשר להדביק בצ'אט לבדיקה."),
        r.kind === "mock" && btn("📋 העתקת החיבור", async () => {
          const x = S.essays[id] || {};
          try { await navigator.clipboard.writeText(`בדקו את החיבור שלי.\nהנושא: ${C.essay.topics[x.topic] || ""}\n\n${x.text || ""}`); toast("הועתק"); } catch { toast("ההעתקה נכשלה"); }
        })),
      only, box];
  }

  /* ---------- settings ---------- */
  function readFile(input, fn) {
    const f = input.files[0];
    if (!f) return;
    f.text().then(t => { const j = parse(t); if (!j) return toast("הקובץ אינו תקין"); fn(j); });
  }
  function loadContent(j) {
    if (!j.idioms || !j.exam) return toast("זה לא קובץ התוכן");
    C = j; if (store.set(C_KEY, JSON.stringify(j))) toast("התוכן נטען"); location.hash = ""; render();
  }
  const filePick = (label, fn) => h("label", { class: "btn wide" }, label, h("input", { type: "file", accept: ".json,application/json", hidden: true, onchange: ev => readFile(ev.target, fn) }));

  function settings() {
    const token = h("input", { type: "password", placeholder: "טוקן GitHub (הרשאת gist בלבד)", autocomplete: "off" });
    const has = !!store.get(T_KEY);
    return [h("h1", null, "הגדרות"),
      card(h("h2", null, "תוכן"), h("p", null, C ? "התוכן טעון." : "טענו את הקובץ content.json."), filePick("טעינת content.json", loadContent)),
      card(h("h2", null, "סנכרון בין מכשירים"),
        h("p", null, "ב־GitHub: Settings → Developer settings → Personal access tokens (classic), לסמן רק gist. את הטוקן מדביקים כאן, בכל מכשיר. הוא נשמר במכשיר בלבד."),
        has ? h("p", null, "הסנכרון פעיל.") : token,
        h("div", { class: "row" },
          has ? [btn("סנכרון עכשיו", doSync), btn("ניתוק", () => { store.del(T_KEY); store.del(G_KEY); setSync(""); render(); })]
              : btn("הפעלה", () => { const v = token.value.trim(); if (!v) return; store.set(T_KEY, v); render(); doSync(); }, "primary")),
        h("p", { id: "syncState", class: "muted" }, syncState)),
      card(h("h2", null, "גיבוי ידני"),
        btn("ייצוא ההתקדמות לקובץ", () => {
          const a = h("a", { href: URL.createObjectURL(new Blob([JSON.stringify(S)], { type: "application/json" })), download: `progress-${Core.dateKey(new Date())}.json` });
          document.body.append(a); a.click(); a.remove();
        }, "wide"),
        filePick("ייבוא ומיזוג", j => {
          if (!j.items) return toast("זה לא קובץ התקדמות");
          S = Core.merge(S, j); save(); toast("מוזג"); render();
        })),
      card(h("h2", null, "איפוס התקדמות"),
        h("p", null, "מוחק נקודות, רצף, שיאים, תשובות, מבחנים וחיבורים. התוכן והסנכרון נשארים. אם הסנכרון פעיל, האיפוס יגיע גם לשאר המכשירים. כדאי לייצא גיבוי לפני כן."),
        btn("🗑 איפוס ההתקדמות", () => {
          if (!confirm("למחוק את כל ההתקדמות, כולל החיבורים? אי אפשר לבטל.")) return;
          S = Object.assign(Core.empty(), { reset: Date.now() }); save(); doSync(); toast("ההתקדמות אופסה"); location.hash = "";
        }, "wide bad"))];
  }

  /* ---------- router ---------- */
  const route = () => location.hash.slice(1).split("/");
  function render() {
    clearInterval(ticker);
    const [page, arg] = route();
    let view;
    if (page === "settings") view = settings();
    else if (!C) view = [h("h1", null, "ברוכים הבאים 👋"), card(h("p", null, "כדי להתחיל טוענים פעם אחת את קובץ התוכן content.json. אחרי זה הכול עובד גם בלי אינטרנט."), filePick("טעינת content.json", loadContent))];
    else {
      const pages = {
        "": home, idioms: () => idiomsMenu(arg || "all"), cards: () => cards(arg), match: () => match(arg),
        quiz: () => idiomQuiz(arg), forms: () => idiomQuiz(arg, true), drill: () => drill(arg), rules: () => rules(arg),
        weak, gaps, blitz: () => arcade("blitz"), survival: () => arcade("survival"), essay: () => essay(arg), exam: () => exam(arg), result: () => result(arg)
      };
      view = (pages[page] || home)();
    }
    $app.replaceChildren(h("div", null, view));
  }
  function onRoute() {
    const r = location.hash.slice(1);
    // Remember where study stopped; home and settings do not count.
    if (r && r !== "settings" && r !== "gaps" && !r.startsWith("result")) { S.last = { route: r, t: Date.now() }; save(); }
    render(); scrollTo(0, 0);
  }
  addEventListener("hashchange", onRoute);
  render();
  doSync();
  if ("serviceWorker" in navigator && location.protocol !== "file:") navigator.serviceWorker.register("sw.js").catch(() => {});
})();
