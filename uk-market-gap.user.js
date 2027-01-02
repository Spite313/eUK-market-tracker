// ==UserScript==
// @name         eUK Market Gap Alert
// @namespace    lux-angelos
// @version      1.8.1
// @description  Home page only: shows a box under Daily Challenge only when UK prices are well above the global best (Q5 food +10%, Q7 weapons +5%, Q1 houses +5%).
// @match        https://www.erepublik.com/en
// @match        https://www.erepublik.com/en/
// @match        https://www.erepublik.com/en?*
// @match        https://www.erepublik.com/en#*
// @grant        GM_xmlhttpRequest
// @grant        GM_getValue
// @grant        GM_setValue
// @connect      service.erepublik.tools
// @run-at       document-idle
// ==/UserScript==

(function () {
    'use strict';
    if (!/^\/en\/?$/.test(location.pathname)) return;   // home page only

    const UK = 29;
    const ITEMS = [
        { name: 'Q5 Food',    industry: 1, quality: 5, limit: 0.10 },
        { name: 'Q7 Weapons', industry: 2, quality: 7, limit: 0.05 },
        { name: 'Q1 Houses',  industry: 4, quality: 1, limit: 0.05 },
    ];
    const REFRESH_MS = 10 * 60 * 1000;   // fetch at most every 10 minutes, shared across tabs
    const BOX_ID = 'euk-market-gap';
    const API = 'https://service.erepublik.tools/api/v1/market/item/';


    // Test mode: open erepublik.com/en?gaptest to show the box with all three items regardless of thresholds,
    // plus any error, and skip the 10-minute cache.
    const TEST = /[?&]gaptest\b/.test(location.search);
    const log = (...a) => console.log('[UK gap]', ...a);
    let lastError = '';

    const getJson = url => new Promise(resolve => {
        try {
            GM_xmlhttpRequest({
                method: 'GET', url, timeout: 15000,
                onload: r => {
                    try { resolve(JSON.parse(r.responseText)); }
                    catch (e) { lastError = `bad reply (HTTP ${r.status}) from ${url}`; resolve(null); }
                },
                onerror: r => { lastError = `request blocked or failed: ${url} ${r && r.error || ''}`; resolve(null); },
                ontimeout: () => { lastError = `timeout: ${url}`; resolve(null); },
            });
        } catch (e) { lastError = 'GM_xmlhttpRequest error: ' + e.message; resolve(null); }
    });

    // Recent replies, shared by uk-market-gap and global-top3 through the browser's storage for erepublik.com, so neither
    // asks for a price the other just got: { "market/industry/quality": { time, offers, best } }. Keep this block the same in both.
    const SHARED_KEY = 'lux-market-replies', SHARED_MS = 10 * 60 * 1000;
    function sharedAll() {
        try {
            const all = JSON.parse(localStorage.getItem(SHARED_KEY)) || {}, now = Date.now();
            return Object.fromEntries(Object.entries(all).filter(([, r]) =>
                r && r.time <= now && now - r.time < SHARED_MS && Array.isArray(r.offers) && r.offers.length));
        } catch (e) { return {}; }
    }
    function sharedGet(path, maxAge) {
        const r = sharedAll()[path];
        return r && Date.now() - r.time < maxAge ? r : null;
    }
    // Empty lists are not shared: one can be a blank reply while the site refreshes.
    function sharedPut(path, offers, best) {
        if (!offers.length) return;
        try {
            const slim = offers.map(({ id, country_id, amount, gross }) => ({ id, country_id, amount, gross }));
            localStorage.setItem(SHARED_KEY, JSON.stringify({ ...sharedAll(), [path]: { time: Date.now(), offers: slim, best: best || null } }));
        } catch (e) { /* storage full or blocked: nothing shared */ }
    }

    // One market's reply: a recent shared one, otherwise from the site.
    async function getMarket(path) {
        const hit = !TEST && sharedGet(path, REFRESH_MS);
        if (hit) return { status: 'ok', offers: hit.offers, time: hit.time };
        const d = await getJson(API + path);
        if (d && d.status === 'ok' && Array.isArray(d.offers)) sharedPut(path, d.offers, d.info && d.info.misc);
        return d;
    }

    // Cheapest gross price in a market, or null if nothing is on sale.
    const cheapest = data => {
        const prices = (data && data.offers || []).map(o => o.gross).filter(p => p > 0);
        return prices.length ? Math.min(...prices) : null;
    };

    async function fetchPrices(prev) {
        const out = [];
        let time = Date.now();              // age of the oldest reply used
        for (const it of ITEMS) {
            const path = `${it.industry}/${it.quality}`;
            const [glob, uk] = await Promise.all([getMarket('0/' + path), getMarket(UK + '/' + path)]);
            // A reply only counts if the API says "ok" and actually sends an offers list.
            // Anything else (error reply, site mid-refresh) is treated as a failed fetch, not as "none for sale".
            const valid = d => d && d.status === 'ok' && Array.isArray(d.offers);
            if (!valid(glob) || !valid(uk)) {
                lastError = lastError || `incomplete reply for ${path}`;
                return null;                        // keep the old data
            }
            time = Math.min(time, glob.time || time, uk.time || time);
            let ukPrice = cheapest(uk);
            // An empty UK list is only believed if the previous check was empty too (rules out a one-off blank reply).
            const before = prev && prev.items.find(x => x.path === path);
            if (ukPrice === null && before && before.uk !== null && !before.emptyOnce) {
                out.push({ name: it.name, path, limit: it.limit, global: cheapest(glob), uk: before.uk, emptyOnce: true });
                continue;
            }
            out.push({ name: it.name, path, limit: it.limit, global: cheapest(glob), uk: ukPrice });
        }
        return { time, items: out };
    }

    async function getPrices() {
        const cached = GM_getValue('prices2', null);
        if (!TEST && cached && Date.now() - cached.time < REFRESH_MS) return cached;
        const fresh = await fetchPrices(cached);
        if (fresh) { GM_setValue('prices2', fresh); return fresh; }
        log('fetch failed:', lastError);
        return cached;
    }

    // Items where the UK is more than the allowed % above the global best.
    const gaps = data => (data ? data.items : []).filter(i =>
        i.global && (TEST || i.uk === null || i.uk > i.global * (1 + i.limit)));

    // The left column is #large_sidebar .sidebar; its first .sidebar_container is the card with Daily Challenge.
    // ePlus adds its xp bar to the same column, so the box goes between the two.
    function findCard() {
        const sidebar = document.querySelector('#large_sidebar .sidebar') || document.querySelector('.sidebar');
        if (!sidebar) return null;
        const cards = [...sidebar.children].filter(k => k.classList.contains('sidebar_container') && k.id !== BOX_ID);
        return cards.find(k => /daily\s*challenge/i.test(k.textContent)) || cards[0] || null;
    }

    // Wait for the card, like ePlus does (the game draws the column after the page loads).
    const waitForCard = (ms = 15000) => new Promise(resolve => {
        if (findCard()) return resolve(true);
        const obs = new MutationObserver(() => { if (findCard()) { obs.disconnect(); resolve(true); } });
        obs.observe(document.documentElement, { childList: true, subtree: true });
        setTimeout(() => { obs.disconnect(); resolve(!!findCard()); }, ms);
    });

    // Returns the box placed directly under the card, or null if the card can't be found (then nothing shows).
    function placeBox() {
        const card = findCard();
        let box = document.getElementById(BOX_ID);
        if (!card) { log('Daily Challenge card not found'); if (box) box.remove(); return null; }
        if (!box) {
            box = document.createElement('div');
            box.id = BOX_ID;
            box.className = 'sidebar_container';
        }
        box.style.cssText = '';   // the game's own .sidebar_container class gives the white card, width and shadow
        addStyle();
        if (card.nextElementSibling !== box) card.insertAdjacentElement('afterend', box);
        return box;
    }

    // Styled to match the game's left card: same white card (via .sidebar_container), the page's own font,
    // dark-grey bold headings like "Daily Challenge", bold figures with grey labels like "3,662 GOLD".
    function addStyle() {
        if (document.getElementById(BOX_ID + '-css')) return;
        const st = document.createElement('style');
        st.id = BOX_ID + '-css';
        st.textContent = `
#${BOX_ID} { margin-top: 10px !important; }
#${BOX_ID} .ukg-inner { padding: 0 4px; text-align: left; font-family: Arial, Helvetica, sans-serif; }
#${BOX_ID} .ukg-head { display: flex; align-items: center; gap: 8px; padding: 4px 0 8px; border-bottom: 1px solid #e5e5e5;
  font-weight: 700; font-size: 12px; color: rgb(90, 90, 90); }
#${BOX_ID} .ukg-icon { width: 16px; height: 16px; flex: none; }
#${BOX_ID} .ukg-row { display: block; padding: 7px 0; border-bottom: 1px solid #e5e5e5; text-decoration: none; }
#${BOX_ID} .ukg-row:last-of-type { border-bottom: 0; padding-bottom: 2px; }
#${BOX_ID} .ukg-row:hover .ukg-name { color: #3c8fb9; }
#${BOX_ID} .ukg-top { display: flex; justify-content: space-between; align-items: baseline; }
#${BOX_ID} .ukg-name { font-weight: 700; font-size: 12px; color: rgb(90, 90, 90); }
#${BOX_ID} .ukg-pct { font-weight: 700; font-size: 12px; color: #d0021b; }
#${BOX_ID} .ukg-pct.ok { color: #6ca000; }
#${BOX_ID} .ukg-sub { font-size: 11px; color: rgb(159, 155, 155); margin-top: 2px; }
#${BOX_ID} .ukg-sub b { color: rgb(90, 90, 90); }
#${BOX_ID} .ukg-note { font-size: 11px; color: rgb(159, 155, 155); padding-top: 6px; word-break: break-all; }`;
        document.head.appendChild(st);
    }

    const ICON = '<svg class="ukg-icon" viewBox="0 0 24 24" fill="none" stroke="#9b9b9b" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">'
        + '<path d="M3 20h18"/><path d="M5 20V10"/><path d="M10 20V6"/><path d="M15 20v-7"/><path d="M20 20V4"/></svg>';

    const fmt = n => n.toLocaleString('en-GB', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

    function render(list, note) {
        let box = document.getElementById(BOX_ID);
        if (!list.length && !note) { if (box) box.remove(); return; }
        box = placeBox();
        if (!box) return;

        const inner = document.createElement('div');
        inner.className = 'ukg-inner';
        const head = document.createElement('div');
        head.className = 'ukg-head';
        head.innerHTML = ICON;
        head.append(TEST ? `Test v${GM_info.script.version}` : 'UK market gap');
        inner.appendChild(head);

        for (const i of list) {
            const row = document.createElement('a');
            row.className = 'ukg-row';
            row.href = `https://erepublik.tools/en/marketplace/items/${UK}/${i.path}/offers`;
            row.target = '_blank';

            const top = document.createElement('div');
            top.className = 'ukg-top';
            const name = document.createElement('span');
            name.className = 'ukg-name';
            name.textContent = i.name;
            const pct = document.createElement('span');
            pct.className = 'ukg-pct';
            const sub = document.createElement('div');
            sub.className = 'ukg-sub';

            if (i.uk === null) {
                pct.textContent = 'none in UK';
                sub.append('global ', Object.assign(document.createElement('b'), { textContent: fmt(i.global) }));
            } else {
                const diff = (i.uk / i.global - 1) * 100;
                pct.textContent = (diff >= 0 ? '+' : '') + diff.toFixed(1) + '%';
                if (diff <= 0) pct.classList.add('ok');
                sub.append(Object.assign(document.createElement('b'), { textContent: fmt(i.uk) }), ' UK · ',
                    Object.assign(document.createElement('b'), { textContent: fmt(i.global) }), ' global');
            }
            top.append(name, pct);
            row.append(top, sub);
            inner.appendChild(row);
        }
        if (note) {
            const n = document.createElement('div');
            n.className = 'ukg-note';
            n.textContent = note;
            inner.appendChild(n);
        }
        box.replaceChildren(inner);
    }

    // Does nothing in a tab that is out of sight; it catches up as soon as the tab is shown.
    let running = false;
    async function run() {
        if (running || document.hidden) return;
        running = true;
        try {
            await waitForCard();
            if (TEST) render([], 'Script running, loading prices…');
            const data = await getPrices();
            render(gaps(data), TEST && !data ? 'Could not load prices: ' + (lastError || 'unknown error') : '');
        } finally { running = false; }
    }

    log('loaded', TEST ? '(test mode)' : '');
    run();
    setInterval(run, REFRESH_MS);
    document.addEventListener('visibilitychange', run);
})();
