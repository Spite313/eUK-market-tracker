// ==UserScript==
// @name         eRep Power Spin Log
// @namespace    http://tampermonkey.net/
// @version      1.2
// @description  Logs every Power Spin you make (prize, slot, cost, time, jackpot level) and checks the results for patterns. Only reads what the game already answers: it never spins and asks the game for nothing. If you agree, your spins are also sent to a shared sheet.
// @updateURL    https://raw.githubusercontent.com/Spite313/eUK-market-tracker/main/erep-power-spin-log.user.js
// @downloadURL  https://raw.githubusercontent.com/Spite313/eUK-market-tracker/main/erep-power-spin-log.user.js
// @match        https://www.erepublik.com/*
// @noframes
// @grant        GM_xmlhttpRequest
// @grant        unsafeWindow
// @grant        GM_registerMenuCommand
// @connect      script.google.com
// @connect      script.googleusercontent.com
// @run-at       document-start
// ==/UserScript==

// How it works: opening the wheel makes the game call POST /main/wheeloffortune-build (the 12 slots, the next cost) and each
// spin calls POST /main/wheeloffortune-spin (the prize won). This script reads those two answers as they arrive.
// The field names come from github.com/driversti/erepublik-api (home/power-spin.md), which marks them as unconfirmed. So the last
// few raw answers are kept, and the panel says so if one could not be read ("Copy raw answers").
// Results are kept per wheel: when the prizes change (Halloween and so on) the counts start again for the new wheel.
// The log is in this browser. CSV files from other players or devices can be added with Import; doubles are skipped.
// Sharing: asked once, can be switched off. Each new spin then goes to the Google Sheet behind SHARE_URL
// (power-spin/power_spin_sheet.gs) with the player id, never the CC balance. "Everyone" shows the sheet's spins, without player ids.
// The tests shuffle (or simulate) the results 1,000 times and count how often chance alone looks as odd as the real log.

(function () {
    'use strict';
    const KEY = "psl-log-v1", MIN_TEST = 50, RUNS = 1000, ALARM = 0.01;
    const COLS = ["id", "time_utc", "erep_day", "erep_time", "citizen_id", "wheel", "slot", "type", "prize", "cost_cc", "spins_bought_together", "place_in_batch", "spins_today", "jackpot_level", "free_spins_left"];
    const SHARE_URL = "https://script.google.com/macros/s/AKfycbx1WH2MuCxhgc6Mv0k-TD5aojiBJINvaEKzNgSmn_oP2d1hzsoIFQJFNYZC55cDw7ZOhg/exec", SHARE_KEY = "8FOn46nf09YeLAlQTOdAGyrJgJTDMdoy";     // no address: everything about sharing is hidden
    const SHARE_ASK = "psl-share-v1";
    const page = typeof unsafeWindow !== "undefined" ? unsafeWindow : window;
    const isObj = x => !!x && typeof x === "object";
    const num = x => x === null || x === undefined || x === "" || !Number.isFinite(Number(x)) ? null : Number(x);

    // ---------- storage ----------
    let store = { rows: [], wheels: {}, raw: [], lastWheel: null }, warning = "";
    function load() {
        try {
            const s = JSON.parse(localStorage.getItem(KEY));
            if (s && Array.isArray(s.rows)) store = { rows: s.rows, wheels: s.wheels || {}, raw: s.raw || [], lastWheel: s.lastWheel || null };
        } catch (e) { /* first run, or storage blocked */ }
    }
    function save() {
        try { localStorage.setItem(KEY, JSON.stringify(store)); return true; }
        catch (e) { warning = "The browser would not save the log (storage full?). Export the CSV now."; return false; }
    }

    // ---------- reading the game's answers ----------
    // eRepublik runs on Los Angeles time; day 1 was 21 November 2007.
    function erepTime(ms) {
        const p = {};
        new Intl.DateTimeFormat("en-GB", { timeZone: "America/Los_Angeles", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
            .formatToParts(new Date(ms)).forEach(x => { p[x.type] = x.value; });
        return { day: Math.round((Date.UTC(+p.year, +p.month - 1, +p.day) - Date.UTC(2007, 10, 20)) / 864e5), time: p.hour + ":" + p.minute + ":" + p.second };
    }
    function hash(s) { let h = 5381; for (let i = 0; i < s.length; i++) h = (h * 33 ^ s.charCodeAt(i)) >>> 0; return h.toString(36); }
    const label = p => String(p.tooltip || p.prize || p.type || "?").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();

    function readWheel(d) {
        const map = isObj(d.prizes) && d.prizes.prizes;
        if (!isObj(map)) return false;
        const slots = {};
        Object.keys(map).forEach(k => { if (isObj(map[k])) slots[k] = { type: String(map[k].type || ""), name: label(map[k]) }; });
        const keys = Object.keys(slots).sort((a, b) => a - b);
        if (!keys.length) return false;
        const id = hash(keys.map(k => k + slots[k].type + slots[k].name).join("|"));
        if (!store.wheels[id]) store.wheels[id] = { slots, theme: d.theme || null, seen: Date.now() };
        store.lastWheel = id; wheelSeen = true;
        return true;
    }
    // Normally the wheel was just opened on this page. If its answer was missed, use a saved wheel only when the prizes won fit it.
    let wheelSeen = false;
    function wheelFor(won) {
        const fits = (id, loose) => store.wheels[id] && won.every(p => { const s = store.wheels[id].slots[p.index]; return s && (loose || s.type === "jackpot" || s.name === label(p)); });
        if (wheelSeen && fits(store.lastWheel, true)) return store.lastWheel;
        if (fits(store.lastWheel)) return store.lastWheel;
        return Object.keys(store.wheels).find(id => fits(id)) || "unknown";
    }
    // Spins bought together get one price. Each costs 100 more than the one before, so it can be split again.
    function splitCost(total, n) {
        if (total === null) return Array(n).fill(null);
        const first = total / n - 50 * (n - 1);
        if (n > 1 && first >= 500 && first % 100 === 0) return Array.from({ length: n }, (_, i) => first + 100 * i);
        return Array(n).fill(Math.round(total / n));
    }
    function readSpin(d, ms) {
        if (d.error) return readWheel(d) || true; // refused: nothing was won
        const won = Array.isArray(d.prizes) ? d.prizes.filter(isObj) : [];
        if (!won.length) return false;
        const n = won.length, wheel = wheelFor(won), when = erepTime(ms);
        const spent = num(isObj(d.account) ? d.account.spent : null), cost = splitCost(spent !== null ? spent : num(d.estCost), n);
        let citizen = ""; try { citizen = String(page.erepublik.citizen.citizenId || ""); } catch (e) { /* not on this page */ }
        const count = num(d.spins);
        won.forEach((p, i) => {
            const slot = num(p.index), known = store.wheels[wheel] && store.wheels[wheel].slots[slot];
            store.rows.push({
                id: citizen + "-" + ms + "-" + (i + 1), t: ms, d: when.day, h: when.time, c: citizen, w: wheel, s: slot,
                p: String(p.prize || p.type || (known && known.type) || ""), n: label(p), cost: cost[i], b: n, bi: i + 1,
                k: count === null ? null : count - n + i + 1, j: num(d.jackpot), f: num(d.free_spin), u: 0 // u: 0 = not sent to the shared sheet yet
            });
        });
        return true;
    }
    function onAnswer(url, text, dateHeader) {
        const m = /wheel-?of-?fortune-(build|spin)\b/i.exec(url);
        if (!m) return;
        load(); // another tab may have added spins
        let d = text; try { if (typeof text === "string") d = JSON.parse(text); } catch (e) { d = null; }
        const kind = m[1].toLowerCase(), server = Date.parse(dateHeader || "");
        // The server's clock has whole seconds only; our own adds the milliseconds that keep two quick spins apart.
        const ms = Number.isFinite(server) ? server + Date.now() % 1000 : Date.now();
        let ok = false;
        try { ok = isObj(d) && (kind === "build" ? (d.error && !d.prizes) || readWheel(d) : readSpin(d, ms)); } catch (e) { ok = false; }
        const raw = typeof text === "string" ? text : JSON.stringify(text);
        store.raw = store.raw.filter(r => r.kind !== kind || !r.ok).slice(-5).concat({ kind, ok: !!ok, t: ms, text: String(raw).slice(0, 12000) });
        if (!ok) warning = "The game's answer was not in the form expected, so this " + (kind === "spin" ? "spin was not logged" : "wheel was not read") + ". Press Copy raw answers and send them to Claude.";
        save();
        active = true;
        if (SHARE_URL && sharing() === null && !panel) openPanel();
        draw();
        if (ok && kind === "spin") share(4000);
    }

    // ---------- sharing ----------
    let sendTimer = null, sending = false, shareNote = "", everyone = null;
    function sharing() { try { const v = localStorage.getItem(SHARE_ASK); return v === "yes" ? true : v === "no" ? false : null; } catch (e) { return false; } }
    function setSharing(on) { try { localStorage.setItem(SHARE_ASK, on ? "yes" : "no"); } catch (e) { /* asked again next time */ } if (!on) { clearTimeout(sendTimer); everyone = null; } else share(0); draw(); }
    const unsent = () => store.rows.filter(r => r.u === 0 && r.c);
    function ask(method, body, done) {
        const fail = why => done({ ok: false, error: why });
        GM_xmlhttpRequest({
            method, url: SHARE_URL + (method === "GET" ? "?key=" + encodeURIComponent(SHARE_KEY) : ""), data: body, timeout: 60000,
            headers: method === "GET" ? {} : { "Content-Type": "text/plain;charset=utf-8" },
            onload: r => { let d = null; try { d = JSON.parse(r.responseText); } catch (e) { /* not our sheet's answer */ } if (d && typeof d.ok === "boolean") done(d); else fail("no usable answer"); },
            onerror: () => fail("no connection"), ontimeout: () => fail("no answer in time")
        });
    }
    // A few seconds after the last spin, so quick spins go together. What fails stays marked and goes with the next spin or page.
    function share(wait) {
        if (!SHARE_URL || sharing() !== true) return;
        clearTimeout(sendTimer);
        sendTimer = setTimeout(() => {
            if (sending) return share(4000);
            load();
            const rows = unsent().slice(0, 200); if (!rows.length) return;
            const wheels = {}; rows.forEach(r => { if (store.wheels[r.w]) wheels[r.w] = store.wheels[r.w]; });
            sending = true;
            ask("POST", JSON.stringify({ key: SHARE_KEY, wheels, spins: rows.map(r => FIELDS.map(f => f === "t" ? new Date(r.t).toISOString() : r[f])) }), d => {
                sending = false;
                if (d.ok && Array.isArray(d.done)) {
                    load(); const done = new Set(d.done); store.rows.forEach(r => { if (done.has(r.id)) r.u = 1; }); save();
                    shareNote = ""; if (d.done.length && unsent().length) share(1000);
                } else shareNote = "Could not send just now (" + d.error + "). It tries again by itself.";
                if (panel) fillPanel();
            });
        }, wait);
    }
    function loadEveryone() {
        message = "Loading everyone's spins..."; fillPanel();
        ask("GET", null, d => {
            message = "";
            if (d.ok && Array.isArray(d.spins)) {
                Object.keys(d.wheels || {}).forEach(id => { if (!store.wheels[id]) store.wheels[id] = d.wheels[id]; });
                everyone = d.spins.map((a, i) => {
                    const r = { id: "e" + i, t: Date.parse(a[0]), d: num(a[1]), h: String(a[2]), c: String(a[3]), w: String(a[4]), s: num(a[5]), p: String(a[6]), n: String(a[7]) };
                    ["cost", "b", "bi", "k", "j", "f"].forEach((f, x) => { r[f] = num(a[8 + x]); });
                    return r;
                }).filter(r => Number.isFinite(r.t)).sort((a, b) => a.t - b.t || a.bi - b.bi);
                shownWheel = null;
            } else message = "Could not load everyone's spins (" + d.error + ").";
            if (panel) fillPanel();
        });
    }

    // ---------- listening ----------
    const WANTED = /wheel-?of-?fortune-/i;
    const proto = page.XMLHttpRequest.prototype, open = proto.open, send = proto.send;
    proto.open = function (method, url) { this._pslUrl = String(url); return open.apply(this, arguments); };
    proto.send = function () {
        if (WANTED.test(this._pslUrl || "")) this.addEventListener("load", function () {
            try { onAnswer(this._pslUrl, this.responseType === "" || this.responseType === "text" ? this.responseText : this.response, this.getResponseHeader("Date")); } catch (e) { console.warn("[Power Spin Log]", e); }
        });
        return send.apply(this, arguments);
    };
    const realFetch = page.fetch;
    if (realFetch) page.fetch = function (input) {
        const url = String(input && input.url || input), answer = realFetch.apply(page, arguments);
        if (WANTED.test(url)) answer.then(r => { const date = r.headers.get("Date"); return r.clone().text().then(t => onAnswer(url, t, date)); }).catch(() => { });
        return answer;
    };

    // ---------- sums ----------
    const isJackpot = r => r.p === "jackpot" || /^jackpot/i.test(r.n) || !!(store.wheels[r.w] && store.wheels[r.w].slots[r.s] && store.wheels[r.w].slots[r.s].type === "jackpot");
    // What a spin landed on. A jackpot may be reported as the prize behind it, so those are put under one name.
    const landed = r => { const s = store.wheels[r.w] && store.wheels[r.w].slots[r.s]; return isJackpot(r) ? "Jackpot" : s ? s.name : r.n; };
    // 95% range for a share (Wilson).
    function range(k, n) {
        const z = 1.96, p = k / n, a = 1 + z * z / n, mid = (p + z * z / (2 * n)) / a, w = z * Math.sqrt(p * (1 - p) / n + z * z / (4 * n * n)) / a;
        return [Math.max(0, mid - w), Math.min(1, mid + w)];
    }
    function shuffle(a) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)), x = a[i]; a[i] = a[j]; a[j] = x; } return a; }
    // How far a table of groups x prizes is from "the group makes no difference".
    function tableOddness(groups, prizes, nG, nP) {
        const t = new Float64Array(nG * nP), g = new Float64Array(nG), q = new Float64Array(nP), n = groups.length;
        for (let i = 0; i < n; i++) { t[groups[i] * nP + prizes[i]]++; g[groups[i]]++; q[prizes[i]]++; }
        let x = 0;
        for (let a = 0; a < nG; a++) for (let b = 0; b < nP; b++) { const e = g[a] * q[b] / n; if (e) x += (t[a * nP + b] - e) ** 2 / e; }
        return x;
    }
    function prizeList(rows, wheel) {
        const names = new Set(), w = store.wheels[wheel];
        if (w) Object.values(w.slots).forEach(s => names.add(s.type === "jackpot" ? "Jackpot" : s.name));
        rows.forEach(r => names.add(landed(r)));
        return [...names];
    }
    // One player's spins on one day: how many, how many jackpots, and after how many spins each one came.
    function playerDays(rows) {
        const m = new Map();
        rows.slice().sort((a, b) => a.t - b.t || a.bi - b.bi).forEach(r => {
            const k = r.c + "/" + r.d; if (!m.has(k)) m.set(k, { c: r.c, d: r.d, n: 0, hits: [], cost: 0 });
            const u = m.get(k); u.n++; u.cost += r.cost || 0; if (isJackpot(r)) u.hits.push(u.n); u.batch = r.b;
        });
        return [...m.values()].sort((a, b) => b.d - a.d || (a.c < b.c ? -1 : 1));
    }
    // Does the jackpot chance itself differ between groups (days, players)? People stop once they have won enough, which makes lucky
    // days short. So every day is simulated the same way: spin until the jackpots wanted are in or the patience runs out. A day that
    // ended on a jackpot shows what was wanted; the other days show how long the patience lasts.
    function jackpotTest(name, rows, key, what) {
        const units = playerDays(rows), ids = [...new Set(units.map(u => u[key]))], n = rows.length, k = units.reduce((a, u) => a + u.hits.length, 0);
        if (ids.length < 2 || k < 5) return { name, p: null, note: ids.length < 2 ? "needs 2 " + what : "needs 5 jackpots" };
        const g = units.map(u => ids.indexOf(u[key])), ends = units.map(u => u.hits.length > 0 && u.n - u.hits[u.hits.length - 1] < u.batch), chance = k / n, base = Math.log(1 - chance);
        const wanted = Math.max(0, ...units.filter((u, i) => ends[i]).map(u => u.hits.length)), patience = units.filter((u, i) => !ends[i]).map(u => u.n);
        const goal = units.map((u, i) => ends[i] ? u.hits.length : wanted > u.hits.length ? wanted : Infinity);
        const longer = units.map((u, i) => ends[i] ? patience.filter(x => x >= u.n) : [u.n]);
        const gap = () => Math.max(1, Math.ceil(Math.log(1 - Math.random()) / base));
        const odd = (ns, ks) => {
            const N = Array(ids.length).fill(0), K = N.slice(); ns.forEach((x, i) => { N[g[i]] += x; K[g[i]] += ks[i]; });
            const fit = (a, b) => (a ? a * Math.log(a / b) : 0) + (b - a ? (b - a) * Math.log((b - a) / b) : 0);
            return N.reduce((a, x, i) => a + fit(K[i], x), 0) - fit(K.reduce((a, b) => a + b, 0), N.reduce((a, b) => a + b, 0));
        };
        const real = odd(units.map(u => u.n), units.map(u => u.hits.length)); let h = 0;
        for (let i = 0; i < RUNS; i++) {
            const ks = [], ns = units.map((u, x) => {
                let at = 0, won = 0;
                const last = longer[x].length ? longer[x][Math.floor(Math.random() * longer[x].length)] : Infinity;
                while (won < goal[x] && (at += gap()) <= last) won++;
                ks.push(won); return won === goal[x] ? at : last;
            });
            if (odd(ns, ks) >= real - 1e-9) h++;
        }
        return { name, p: (h + 1) / (RUNS + 1) };
    }
    function tests(all, wheel) {
        const rows = all.slice().sort((a, b) => a.c < b.c ? -1 : a.c > b.c ? 1 : a.t - b.t || a.bi - b.bi);
        const names = prizeList(rows, wheel), at = new Map(names.map((x, i) => [x, i])), nP = names.length, n = rows.length;
        const prizes = rows.map(r => at.get(landed(r))), out = [];
        // 1. Equal chances? Compared with simulated wheels where every slot is equally likely.
        const w = store.wheels[wheel], slotsOf = names.map(x => w ? Object.values(w.slots).filter(s => (s.type === "jackpot" ? "Jackpot" : s.name) === x).length : 1);
        const total = slotsOf.reduce((a, b) => a + b, 0), share = slotsOf.map(x => x / total), pick = [];
        slotsOf.forEach((x, i) => { for (let a = 0; a < x; a++) pick.push(i); });
        const away = c => c.reduce((x, k, i) => share[i] ? x + (k - n * share[i]) ** 2 / (n * share[i]) : x, 0);
        const count = a => { const c = Array(nP).fill(0); a.forEach(x => c[x]++); return c; };
        const real = away(count(prizes)); let hits = 0;
        for (let i = 0; i < RUNS; i++) { const c = Array(nP).fill(0); for (let a = 0; a < n; a++) c[pick[Math.floor(Math.random() * pick.length)]]++; if (away(c) >= real - 1e-9) hits++; }
        out.push({ name: "Every slot equally likely?", p: (hits + 1) / (RUNS + 1), odd: "No, uneven", fine: "Could be, so far" });
        // 2. The same prize twice in a row, within one player's day.
        const pairs = [];
        for (let i = 1; i < n; i++) if (rows[i].c === rows[i - 1].c && rows[i].d === rows[i - 1].d) pairs.push(i);
        if (pairs.length >= 30) {
            const same = a => pairs.reduce((x, i) => x + (a[i] === a[i - 1] ? 1 : 0), 0);
            const got = same(prizes), sims = [], mix = prizes.slice();
            for (let i = 0; i < RUNS; i++) sims.push(same(shuffle(mix)));
            const up = sims.filter(x => x >= got).length, down = sims.filter(x => x <= got).length, mean = sims.reduce((a, b) => a + b, 0) / RUNS;
            out.push({ name: "Last prize affects the next?", p: Math.min(1, 2 * (Math.min(up, down) + 1) / (RUNS + 1)), note: got + " repeats, about " + Math.round(mean) + " expected" });
        } else out.push({ name: "Last prize affects the next?", p: null, note: "needs 30 spins that follow another" });
        // 3-7. Do the chances differ between groups of spins?
        const place = new Map(), order = rows.map(r => { const k = r.c + "/" + r.d; place.set(k, (place.get(k) || 0) + 1); return r.k || place.get(k); });
        const split = (name, keys, noJackpot) => {
            const size = {}; keys.forEach(k => { size[k] = (size[k] || 0) + 1; });
            const big = Object.keys(size).filter(k => size[k] >= 10);
            if (big.length < 2) return out.push({ name, p: null, note: "needs 10+ spins in two groups" });
            const g = [], p = []; keys.forEach((k, i) => { if (noJackpot && landed(rows[i]) === "Jackpot") return; const x = big.indexOf(String(k)); if (x >= 0) { g.push(x); p.push(prizes[i]); } });
            const seen = tableOddness(g, p, big.length, nP), mix = p.slice(); let h = 0;
            for (let i = 0; i < RUNS; i++) if (tableOddness(g, shuffle(mix), big.length, nP) >= seen - 1e-9) h++;
            out.push({ name, p: (h + 1) / (RUNS + 1) });
        };
        split("Spin number in the day (so cost)?", order.map(x => x <= 5 ? "1-5" : x <= 10 ? "6-10" : x <= 20 ? "11-20" : "21+"));
        // The jackpot alone: do its wins sit earlier or later in the day's spins than chance puts them?
        const jack = at.has("Jackpot") ? rows.reduce((a, r, i) => landed(r) === "Jackpot" ? a.concat(i) : a, []) : [];
        if (jack.length >= 5) {
            const sum = a => jack.reduce((x, _, i) => x + a[i], 0), got = jack.reduce((x, i) => x + order[i], 0), mix = order.slice(); let up = 0, down = 0;
            for (let i = 0; i < RUNS; i++) { const x = sum(shuffle(mix)); if (x >= got) up++; if (x <= got) down++; }
            out.push({ name: "Jackpot early or late in the day?", p: Math.min(1, 2 * (Math.min(up, down) + 1) / (RUNS + 1)), note: "average spin " + Math.round(got / jack.length) + ", all spins " + Math.round(order.reduce((a, b) => a + b, 0) / n) });
        } else out.push({ name: "Jackpot early or late in the day?", p: null, note: "needs 5 jackpots" });
        out.push(jackpotTest("Jackpot chance changes from day to day?", rows, "d", "days"));
        if (new Set(rows.map(r => r.c)).size > 1) out.push(jackpotTest("Jackpot chance differs between players?", rows, "c", "players"));
        split("Time of day?", rows.map(r => Math.floor(parseInt(r.h, 10) / 6)));
        split("Other prizes: one day against another?", rows.map(r => r.d), true);
        split("Single spins against 5 at once?", rows.map(r => r.b > 1 ? "multi" : "single"));
        return out;
    }

    // ---------- CSV ----------
    const FIELDS = ["id", "t", "d", "h", "c", "w", "s", "p", "n", "cost", "b", "bi", "k", "j", "f"], NUMBERS = ["d", "s", "cost", "b", "bi", "k", "j", "f"];
    function toCsv(rows) {
        const cell = x => { x = x === null || x === undefined ? "" : String(x); if (/^[=@+\-]/.test(x) && !/^-?\d/.test(x)) x = "'" + x; return /[",\n]/.test(x) ? '"' + x.replace(/"/g, '""') + '"' : x; };
        return [COLS.join(",")].concat(rows.map(r => FIELDS.map(f => cell(f === "t" ? new Date(r.t).toISOString() : r[f])).join(","))).join("\r\n");
    }
    function parseCsv(text) {
        const out = [[""]]; let q = false;
        text = text.replace(/^\uFEFF/, "");
        for (let i = 0; i < text.length; i++) {
            const ch = text[i], line = out[out.length - 1];
            if (q) { if (ch === '"') { if (text[i + 1] === '"') { line[line.length - 1] += '"'; i++; } else q = false; } else line[line.length - 1] += ch; }
            else if (ch === '"') q = true;
            else if (ch === ",") line.push("");
            else if (ch === "\n") out.push([""]);
            else if (ch !== "\r") line[line.length - 1] += ch;
        }
        return out.filter(l => l.length > 1);
    }
    function importCsv(text) {
        const lines = parseCsv(text), head = lines.shift() || [], col = COLS.map(c => head.indexOf(c));
        if (col.some(i => i < 0)) return "That file is not a Power Spin Log export.";
        const have = new Set(store.rows.map(r => r.id)); let added = 0, doubles = 0, bad = 0;
        lines.forEach(l => {
            const r = {}; FIELDS.forEach((f, i) => { const v = (l[col[i]] || "").replace(/^'(?=[=@+\-])/, ""); r[f] = f === "t" ? Date.parse(v) : NUMBERS.includes(f) ? num(v) : v; });
            if (!r.id || !r.n || !Number.isFinite(r.t)) { bad++; return; }
            if (have.has(r.id)) { doubles++; return; }
            have.add(r.id); store.rows.push(r); added++;
        });
        store.rows.sort((a, b) => a.t - b.t || a.bi - b.bi);
        save();
        return added + " spins added" + (doubles ? ", " + doubles + " already here" : "") + (bad ? ", " + bad + " lines could not be read" : "") + ".";
    }

    // ---------- panel ----------
    let active = false, panel = null, button = null, shownWheel = null, message = "", cache = { key: "", list: [] };
    const CSS = "#psl-btn{position:fixed;left:10px;bottom:10px;z-index:2147483000;background:#1d2733;color:#fff;border:1px solid #4a5b6e;border-radius:18px;padding:8px 12px;font:600 13px Arial,sans-serif;cursor:pointer}" +
        "#psl{position:fixed;left:10px;bottom:54px;z-index:2147483000;width:430px;max-width:calc(100vw - 20px);max-height:calc(100vh - 80px);box-sizing:border-box;overflow:auto;background:#18212c;color:#e8eef5;border:1px solid #4a5b6e;border-radius:8px;padding:12px;font:13px/1.45 Arial,sans-serif;text-align:left}" +
        "#psl *{box-sizing:border-box}#psl h4{margin:14px 0 4px;font:600 13px Arial,sans-serif;color:#fff}#psl .t{font:700 15px Arial,sans-serif;color:#fff;margin:0 0 4px}#psl .m{color:#a9b8c8;font-size:12px}" +
        "#psl .w{background:#5a3a10;color:#ffe3b3;padding:6px 8px;border-radius:4px;margin:6px 0}#psl table{width:100%;border-collapse:collapse;color:inherit;background:none}#psl td,#psl th{padding:3px 4px;border:0;border-bottom:1px solid #2c3a4a;text-align:left;vertical-align:top;font-size:12px;color:inherit;background:none}" +
        "#psl th{color:#a9b8c8;font-weight:400}#psl .r{text-align:right}#psl .hot{color:#ffc46b}#psl button,#psl select{background:#2a3848;color:#fff;border:1px solid #4a5b6e;border-radius:4px;padding:6px 9px;margin:8px 6px 0 0;font:12px Arial,sans-serif;cursor:pointer;height:auto;width:auto;max-width:100%}";
    function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; }
    function table(head, lines) {
        const t = el("table"), h = el("tr"); head.forEach((x, i) => h.append(el("th", i ? "r" : "", x))); t.append(h);
        lines.forEach(l => { const tr = el("tr", l.hot ? "hot" : ""); l.cells.forEach((x, i) => tr.append(el("td", i ? "r" : "", x))); t.append(tr); });
        return t;
    }
    function act(text, fn) { const b = el("button", "", text); b.type = "button"; b.addEventListener("click", fn); return b; }
    function wheelName(id) {
        const rows = (everyone || store.rows).filter(r => r.w === id), last = rows[rows.length - 1], w = store.wheels[id];
        return (id === "unknown" ? "Wheel not seen" : "Wheel " + id) + (w && w.theme ? " (" + String(w.theme) + ")" : "") + ": " + rows.length + " spins" + (last ? ", last on day " + last.d : "");
    }
    function fillPanel() {
        panel.textContent = "";
        panel.append(el("div", "t", "Power Spin Log"));
        if (warning) panel.append(el("div", "w", warning));
        if (message) panel.append(el("div", "w", message));
        if (SHARE_URL) {
            const on = sharing(), left = unsent().length, mine = store.rows.filter(r => r.u !== undefined).length;
            if (on === null) {
                const box = el("div", "w", "Share your spins to help work out the odds? Each spin is sent by itself to a Google Sheet run by Spite313: your player id, the prize, cost and time. Not your CC balance. You can then see everyone's results too.");
                box.append(el("br"), act("Yes, share", () => setSharing(true)), act("No", () => setSharing(false))); panel.append(box);
            } else {
                panel.append(el("div", "m", on ? "Sharing is on: " + (mine - left) + " of " + mine + " spins sent. " + shareNote : "Sharing is off."));
                panel.append(act(on ? "Stop sharing" : "Share my spins", () => setSharing(!on)));
                if (on) panel.append(act(everyone ? "Show my spins" : "Show everyone's spins", () => { if (everyone) { everyone = null; shownWheel = null; fillPanel(); } else loadEveryone(); }));
            }
        }
        const from = everyone || store.rows, ids = [...new Set(from.map(r => r.w))], newest = from.length ? from[from.length - 1].w : null;
        const wheel = ids.includes(shownWheel) ? shownWheel : newest, rows = from.filter(r => r.w === wheel), n = rows.length;
        if (everyone) panel.append(el("h4", "", "Everyone's spins"));
        if (!n && everyone) panel.append(el("div", "m", "Nobody has shared a spin yet."));
        else if (!n) panel.append(el("div", "m", "No spins logged yet. Spin as you normally do and each result appears here."));
        else {
            if (ids.length > 1) {
                const s = el("select"); ids.forEach(id => { const o = el("option", "", wheelName(id)); o.value = id; o.selected = id === wheel; s.append(o); });
                s.addEventListener("change", () => { shownWheel = s.value; fillPanel(); }); panel.append(s);
            }
            const spent = rows.reduce((a, r) => a + (r.cost || 0), 0), players = new Set(rows.map(r => r.c)).size, jack = rows.map(isJackpot), since = n - 1 - jack.lastIndexOf(true), hits = jack.filter(Boolean).length;
            panel.append(el("div", "m", n + " spins, " + spent.toLocaleString("en-GB") + " CC spent" + (players > 1 ? ", " + players + " players" : "") + ". Jackpots: " + hits + (hits && players === 1 ? ", last one " + since + " spins ago" : "") + "."));
            panel.append(el("h4", "", "Prizes"));
            const count = {}; prizeList(rows, wheel).forEach(x => { count[x] = 0; }); rows.forEach(r => { count[landed(r)]++; });
            panel.append(table(["Prize", "Won", "Share", "Likely numbers out of 100"], Object.keys(count).sort((a, b) => count[b] - count[a]).map(x => {
                const q = range(count[x], n);
                return { hot: x === "Jackpot", cells: [x, count[x], (100 * count[x] / n).toFixed(1) + "%", (100 * q[0]).toFixed(0) + " to " + (100 * q[1]).toFixed(0)] };
            })));
            panel.append(el("div", "m", "The last column is the 95% range: the real chance is probably in there. It narrows as you log more spins."));
            const days = playerDays(rows);
            panel.append(el("h4", "", "Jackpots by day"));
            panel.append(table([players > 1 ? "Day / player" : "Day", "Spins", "CC spent", "Jackpots", "Won on spin"], days.slice(0, 12).map(u => ({ cells: [u.d + (players > 1 ? " / " + u.c : ""), u.n, u.cost.toLocaleString("en-GB"), u.hits.length, u.hits.join(", ") || "-"] }))));
            panel.append(el("h4", "", "Patterns"));
            if (n < MIN_TEST) panel.append(el("div", "m", "The checks start at " + MIN_TEST + " spins on the same wheel (" + (MIN_TEST - n) + " to go)."));
            else {
                const key = (everyone ? "all/" : "") + wheel + "/" + n + "/" + rows[n - 1].id; if (cache.key !== key) cache = { key, list: tests(rows, wheel) };
                panel.append(table(["Check", "Result", "Chance it is luck"], cache.list.map(t => {
                    const odd = t.p !== null && t.p < ALARM;
                    return { hot: odd, cells: [t.name + (t.note ? " (" + t.note + ")" : ""), t.p === null ? "not yet" : odd ? t.odd || "Possible pattern" : t.fine || "No sign of it", t.p === null ? "" : t.p < 0.002 ? "under 0.2%" : (100 * t.p).toFixed(t.p < 0.1 ? 1 : 0) + "%"] };
                })));
                panel.append(el("div", "m", "\"Chance it is luck\" is how often pure chance would look at least this odd. Below 1% is marked. With this many checks, one will be marked by accident now and then, so see if it holds on new spins."));
            }
            panel.append(el("h4", "", "Last 10 spins"));
            panel.append(table(["Prize", "Slot", "Cost", "Day", "Time"], rows.slice(-10).reverse().map(r => ({ hot: isJackpot(r), cells: [r.n, r.s === null ? "" : r.s, r.cost === null ? "" : r.cost, r.d, r.h] }))));
        }
        const file = el("input"); file.type = "file"; file.accept = ".csv,text/csv"; file.style.display = "none";
        file.addEventListener("change", () => { const f = file.files[0]; if (f) f.text().then(t => { load(); message = importCsv(t); draw(); }); });
        panel.append(file);
        if (store.rows.length) panel.append(act("Export CSV", () => {
            const a = el("a"); a.href = URL.createObjectURL(new Blob(["\uFEFF" + toCsv(store.rows)], { type: "text/csv" })); a.download = "power-spin-log-day-" + erepTime(Date.now()).day + ".csv";
            document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 10000);
        }));
        panel.append(act("Import CSV", () => file.click()));
        if (store.raw.length) panel.append(act("Copy raw answers", () => {
            navigator.clipboard.writeText(JSON.stringify(store.raw, null, 1)).then(() => { message = "Copied. They include your CC balance."; fillPanel(); }, () => { message = "The browser did not allow copying."; fillPanel(); });
        }));
        if (store.rows.length) panel.append(act("Clear log", () => {
            if (!confirm("Delete all " + store.rows.length + " logged spins from this browser? Export the CSV first if you want to keep them.")) return;
            store = { rows: [], wheels: store.wheels, raw: [], lastWheel: store.lastWheel }; warning = message = ""; save(); draw();
        }));
        panel.append(act("Close", () => { panel.remove(); panel = null; message = ""; }));
    }
    function openPanel() { if (!button) draw(); if (!button) return; load(); panel = el("div"); panel.id = "psl"; document.body.append(panel); fillPanel(); }
    // The wheel runs on the last two days of the month, in game time (the day starts at 08:00 UK).
    const wheelDays = () => { const p = new Intl.DateTimeFormat("en-CA", { timeZone: "America/Los_Angeles", year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()).split("-"); return +p[2] >= new Date(Date.UTC(+p[0], +p[1], 0)).getUTCDate() - 1; };
    // On those days the button is on the home page. On any day it appears on a page once the wheel has been opened there (special
    // events). At other times the log opens from Tampermonkey's own menu.
    function draw() {
        if (!document.body) return;
        if (!active && !(wheelDays() && /^\/[a-z]{2}(-[a-z]{2})?\/?$/i.test(location.pathname))) return;
        if (!button) {
            const s = el("style"); s.textContent = CSS; document.head.append(s);
            button = act("", () => { if (panel) { panel.remove(); panel = null; message = ""; } else openPanel(); });
            button.id = "psl-btn"; document.body.append(button);
        }
        button.textContent = (warning ? "⚠ " : "") + "Spin log: " + store.rows.length;
        if (panel) fillPanel();
    }
    if (typeof GM_registerMenuCommand === "function") GM_registerMenuCommand("Open the spin log", () => { active = true; if (!panel) openPanel(); });
    load();
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", draw); else draw();
    if (unsent().length) share(5000);
})();
