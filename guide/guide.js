// What every guide page does in the browser: the dark or light mode, Copy,
// note cards that light their lines, the wisdom checks, and the scenes of a
// game night. It loads in the page's <head>, so the mode is set before
// anything is drawn. Nothing is saved: a reload starts every check fresh.

// ---------- Mode: the system setting, and L to switch ----------
const system = matchMedia("(prefers-color-scheme: dark)");
let chosen = null; // set by L, and then the system setting no longer moves it

// Dungeon or Lintel, by the reader's L or else the system setting.
function applyMode() {
  const mode = chosen ?? (system.matches ? "dark" : "light");
  document.documentElement.dataset.mode = mode;
}
applyMode();
system.addEventListener("change", applyMode);
document.addEventListener("keydown", (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey) return;
  if (e.target.closest("input, textarea, [contenteditable]")) return;
  if (e.key !== "l" && e.key !== "L") return;
  chosen = document.documentElement.dataset.mode === "dark" ? "light" : "dark";
  applyMode();
});

// ---------- Copy ----------
// Copies `text` and says so on the button for a moment.
function copyText(text, button) {
  const done = () => {
    const was = button.textContent;
    button.textContent = "Copied";
    button.classList.add("ok");
    setTimeout(() => {
      button.textContent = was;
      button.classList.remove("ok");
    }, 1200);
  };
  const fallback = () => {
    const area = document.createElement("textarea");
    area.value = text;
    document.body.append(area);
    area.select();
    document.execCommand("copy");
    area.remove();
    done();
  };
  if (navigator.clipboard)
    navigator.clipboard.writeText(text).then(done, fallback);
  else fallback();
}

// ---------- Note cards and their lines ----------
// Pointing at a note lights its lines, and pointing at a line lights its note.
function light(wrap, notes) {
  wrap
    .querySelectorAll(".ln.hl, .on")
    .forEach((x) => x.classList.remove("hl", "on"));
  for (const n of notes) {
    wrap.querySelectorAll(".ln").forEach((x) => {
      if (x.dataset.owners.split(" ").includes(n)) x.classList.add("hl");
    });
    wrap
      .querySelectorAll(`[data-note="${n}"]`)
      .forEach((x) => x.classList.add("on"));
  }
}
document.addEventListener("pointerover", (e) => {
  const wrap = e.target.closest(".linked");
  document.querySelectorAll(".linked").forEach((w) => {
    if (w !== wrap && !w.querySelector(".flash")) light(w, []);
  });
  if (!wrap) return;
  const note = e.target.closest("[data-note]");
  const line = e.target.closest(".ln");
  light(
    wrap,
    note
      ? [note.dataset.note]
      : line
        ? line.dataset.owners.split(" ").filter(Boolean)
        : [],
  );
});

// ---------- Wisdom checks ----------
// The page's checks, from the JSON at its foot. Each pick is marked at once:
// a wrong pick stays marked with its why and a link to the note to reread,
// and a right pick closes the question.
const KIND = { concept: "Concept", predict: "Predict", choice: "Which choice" };
let BANK = {};
const answers = {}; // check id → option indexes picked, in order

// The words on a wrong pick's link: the note or step to go back to.
const rereadText = (q) =>
  q.reread.startsWith("step-")
    ? `Reread step ${q.reread.slice(5)}.`
    : `Reread note (${q.reread}).`;

// One check as HTML, with every pick so far marked, and whether it's done.
function question(id) {
  const q = BANK[id];
  const picks = answers[id] ?? [];
  const done = picks.some((i) => q.opts[i].ok);
  const opts = q.opts
    .map((o, i) => {
      const picked = picks.includes(i);
      const cls = picked ? (o.ok ? "right" : "wrong") : "";
      const link = o.ok
        ? ""
        : ` <a href="#" data-reread="${q.reread}">${rereadText(q)}</a>`;
      const why = picked
        ? `<div class="why"><b>${o.ok ? "Success." : "Not yet."}</b> ${o.why}${link}</div>`
        : "";
      return `<li class="opt ${cls}" data-q="${id}" data-i="${i}"><span class="key">${"ABCD"[i]}</span><span>${o.t}</span>${why}</li>`;
    })
    .join("");
  return {
    done,
    html: `<div class="qk">Wisdom check · ${KIND[q.kind]}</div><div class="qt">${q.q}</div><ul class="opts">${opts}</ul>`,
  };
}

// Draws a check into its box on the page.
function renderCheck(box) {
  const { done, html } = question(box.dataset.check);
  box.innerHTML = html;
  box.classList.toggle("done", done);
}

// The line that ends a page whose checks are all right.
function updatePassed() {
  const passed = document.querySelector(".passed");
  if (!passed) return;
  const ids = Object.keys(BANK);
  passed.hidden = !ids.every((id) =>
    (answers[id] ?? []).some((i) => BANK[id].opts[i].ok),
  );
}

// A wrong answer's link scrolls to the note card, or the step, and flashes
// it, with its code lines lit.
function reread(target) {
  const el = target.startsWith("step-")
    ? document.getElementById(target)
    : document.querySelector(`[data-note="${target}"]`);
  if (!el) return;
  el.scrollIntoView({ behavior: "smooth", block: "center" });
  el.classList.remove("flash");
  void el.offsetWidth;
  el.classList.add("flash");
  // Clear it once the flash ends, so pointing elsewhere unlights the panel.
  el.addEventListener("animationend", () => el.classList.remove("flash"), {
    once: true,
  });
  const wrap = el.closest(".linked");
  if (wrap) {
    light(wrap, [target]);
    setTimeout(() => light(wrap, []), 2500);
  }
}

document.addEventListener("click", (e) => {
  const copy = e.target.closest("[data-copy]");
  if (copy) return copyText(decodeURIComponent(copy.dataset.copy), copy);
  const link = e.target.closest("[data-reread]");
  if (link) {
    e.preventDefault();
    return reread(link.dataset.reread);
  }
  const opt = e.target.closest(".opt");
  if (!opt) return;
  const box = opt.closest(".q");
  if (box.classList.contains("done")) return;
  const id = opt.dataset.q;
  answers[id] = [...new Set([...(answers[id] ?? []), Number(opt.dataset.i)])];
  renderCheck(box);
  updatePassed();
});

document.addEventListener("DOMContentLoaded", () => {
  const data = document.getElementById("checks");
  BANK = data ? JSON.parse(data.textContent) : {};
  document.querySelectorAll(".q[data-check]").forEach(renderCheck);
});

// ---------- The RAG charts ----------
// One part shows at a time. Its explanation is under the chart, the parts
// before it stay drawn, and the ones after it are faint. Clicking a part or
// its tab shows it, the arrow keys move along the tabs, and Play goes through
// them all.
const PLAY_MS = 4000; // how long Play rests on each part
const playing = new Map(); // each chart Play is running on → its timer

// Shows part `n` of a chart and plays its animation from the start.
function showPart(chart, n) {
  chart.querySelectorAll("svg .part").forEach((part, i) => {
    part.classList.toggle("on", i <= n);
    part.classList.remove("now");
    if (i !== n) return;
    void part.getBoundingClientRect(); // so the animation restarts
    part.classList.add("now");
    // On a phone the chart is wider than the screen, so bring the part in.
    const wrap = chart.querySelector(".ragwrap");
    const box = part.getBoundingClientRect();
    const middle = box.left + box.width / 2;
    const frame = wrap.getBoundingClientRect();
    wrap.scrollBy({
      left: middle - frame.left - frame.width / 2,
      behavior: "smooth",
    });
  });
  chart.querySelectorAll('[role="tab"]').forEach((tab, i) => {
    tab.setAttribute("aria-selected", String(i === n));
    tab.tabIndex = i === n ? 0 : -1;
  });
  chart.querySelectorAll('[role="tabpanel"]').forEach((panel, i) => {
    panel.hidden = i !== n;
  });
}

// The part showing, and how many there are.
const partShown = (chart) =>
  Number(chart.querySelector('[aria-selected="true"]').dataset.part);
const partCount = (chart) => chart.querySelectorAll('[role="tab"]').length;

function stopPlaying(chart) {
  clearInterval(playing.get(chart));
  playing.delete(chart);
  chart.querySelector(".play").textContent = "Play";
}

// Plays from the part showing to the last, then stops there. From the last, it
// starts over.
function play(chart) {
  const from = partShown(chart);
  showPart(chart, from === partCount(chart) - 1 ? 0 : from);
  chart.querySelector(".play").textContent = "Pause";
  const timer = setInterval(() => {
    const next = partShown(chart) + 1;
    showPart(chart, next);
    if (next === partCount(chart) - 1) stopPlaying(chart);
  }, PLAY_MS);
  playing.set(chart, timer);
}

document.addEventListener("click", (e) => {
  const chart = e.target.closest(".rag");
  if (!chart) return;
  if (e.target.closest(".play")) {
    if (playing.has(chart)) stopPlaying(chart);
    else play(chart);
    return;
  }
  const part = e.target.closest("[data-part]");
  if (!part) return;
  stopPlaying(chart);
  showPart(chart, Number(part.dataset.part));
});

document.addEventListener("keydown", (e) => {
  const tab = e.target.closest('.rag [role="tab"]');
  const step = { ArrowRight: 1, ArrowLeft: -1 }[e.key];
  if (!tab || !step) return;
  e.preventDefault();
  const chart = tab.closest(".rag");
  const n = Number(tab.dataset.part) + step;
  if (n < 0 || n >= partCount(chart)) return;
  stopPlaying(chart);
  showPart(chart, n);
  chart.querySelectorAll('[role="tab"]')[n].focus();
});

/* ---------- The case file ---------- */
// Shows one panel of one case, and marks the layers behind it. Past the
// questions comes what went wrong, then the fix. `focus` moves the keyboard to
// the new panel's heading, since the button just pressed is gone.
function showCase(file, place, step, focus) {
  const pick = file.querySelector(`[data-pick="${place}"]`);
  const end = Number(pick.dataset.end);
  const over = step - Number(pick.dataset.asks);
  file
    .querySelectorAll("[data-pick]")
    .forEach((b) => b.setAttribute("aria-pressed", String(b === pick)));
  file.querySelectorAll(".layers li").forEach((li, i) => {
    const here = over < 0 && i === step;
    const no = over === 0 && i === end;
    const yes = over < 0 ? i < step : i < end || (over > 0 && i === end);
    li.className = here ? "here" : no ? "no" : yes ? "yes" : "";
    if (here || no) li.setAttribute("aria-current", "step");
    else li.removeAttribute("aria-current");
  });
  file.querySelectorAll(".desk").forEach((desk) => {
    desk.hidden =
      desk.dataset.case !== String(place) || desk.dataset.step !== String(step);
    const hint = desk.querySelector(".hint");
    if (hint) hint.textContent = "";
    if (!desk.hidden && focus) {
      desk.querySelector("h4").focus({ preventScroll: true });
    }
  });
}

document.addEventListener("click", (e) => {
  const button = e.target.closest(".casefile button");
  if (!button) return;
  const file = button.closest(".casefile");
  if (button.dataset.pick) {
    showCase(file, Number(button.dataset.pick), 0, false);
    return;
  }
  const desk = button.closest(".desk");
  const place = Number(desk.dataset.case);
  const step = Number(desk.dataset.step);
  if ("wrong" in button.dataset) {
    const hint = desk.querySelector(".hint");
    hint.textContent = `Look again. ${hint.dataset.hint}`;
  } else if ("again" in button.dataset) showCase(file, place, 0, true);
  else if ("next" in button.dataset) showCase(file, place + 1, 0, true);
  else showCase(file, place, step + 1, true);
});

/* ---------- The game nights ---------- */
// A night's page shows one scene. The address names a moment, such as
// `#0:11:24`, the way a citation prints it. This opens the scene that moment is
// in, and marks the paragraph when it isn't the scene's first.
function openMoment() {
  const reader = document.querySelector(".reader");
  const moment = /^#(\d+):(\d\d):(\d\d)$/.exec(location.hash);
  if (!reader) return;
  const seconds = (clock) =>
    clock.split(":").reduce((total, part) => total * 60 + Number(part), 0);
  const said = [...reader.querySelectorAll(".said, .gap")];
  const at = moment ? seconds(moment[0].slice(1)) : 0;
  const cited = said.findLast((p) => seconds(p.id) <= at) ?? said[0];
  const scene = cited.closest(".scene");
  const scenes = [...reader.querySelectorAll(".scene")];
  scenes.forEach((s) => s.classList.toggle("open", s === scene));
  reader.querySelectorAll(".scenebar a").forEach((a, i) => {
    if (scenes[i] === scene) a.setAttribute("aria-current", "true");
    else a.removeAttribute("aria-current");
  });
  const first = !moment || cited === scene.querySelector(".said");
  said.forEach((p) => p.classList.toggle("cited", p === cited && !first));
  if (!moment) return;
  if (first) reader.scrollIntoView();
  else cited.scrollIntoView({ block: "center" });
}
document.addEventListener("DOMContentLoaded", openMoment);
// The browser scrolls to the paragraph itself as the page finishes loading, so
// this runs again after it.
addEventListener("load", openMoment);
addEventListener("hashchange", openMoment);
