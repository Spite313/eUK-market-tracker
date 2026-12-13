// ==UserScript==
// @name         eUK Market Gap Alert
// @namespace    lux-angelos
// @version      1.6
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

    // Cheapest gross price in a market, or null if nothing is on sale.
    const cheapest = data => {
        const prices = (data && data.offers || []).map(o => o.gross).filter(p => p > 0);
        return prices.length ? Math.min(...prices) : null;
    };

    async function fetchPrices() {
        const out = [];
        for (const it of ITEMS) {
            const path = `${it.industry}/${it.quality}`;
            const [glob, uk] = await Promise.all([getJson(API + '0/' + path), getJson(API + UK + '/' + path)]);
            if (!glob || !uk) return null;          // network/API problem: keep the old data
            out.push({ name: it.name, path, limit: it.limit, global: cheapest(glob), uk: cheapest(uk) });
        }
        return { time: Date.now(), items: out };
    }

    async function getPrices() {
        const cached = GM_getValue('prices', null);
        if (!TEST && cached && Date.now() - cached.time < REFRESH_MS) return cached;
        const fresh = await fetchPrices();
        if (fresh) { GM_setValue('prices', fresh); return fresh; }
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
        box.style.cssText = 'position:static;padding:10px 12px;background:#fff4e5;border-left:4px solid #e8590c;font:13px Arial,sans-serif;color:#333;text-align:left;box-sizing:border-box';
        if (card.nextElementSibling !== box) card.insertAdjacentElement('afterend', box);
        return box;
    }

    function render(list, note) {
        let box = document.getElementById(BOX_ID);
        if (!list.length && !note) { if (box) box.remove(); return; }
        box = placeBox();
        if (!box) return;
        box.textContent = '';

        const title = document.createElement('div');
        title.textContent = TEST ? `🧪 TEST v${GM_info.script.version} – UK vs global` : '⚠ UK market above global';
        title.style.cssText = 'font-weight:bold;color:#c2410c;margin-bottom:6px';
        box.appendChild(title);

        for (const i of list) {
            const row = document.createElement('a');
            row.href = `https://erepublik.tools/en/marketplace/items/${UK}/${i.path}/offers`;
            row.target = '_blank';
            row.style.cssText = 'display:block;color:#333;text-decoration:none;margin:3px 0';
            row.textContent = i.uk === null
                ? `${i.name}: none on sale in UK (global ${i.global.toFixed(2)})`
                : `${i.name}: ${i.uk.toFixed(2)} vs ${i.global.toFixed(2)} (${i.uk >= i.global ? '+' : ''}${((i.uk / i.global - 1) * 100).toFixed(1)}%)`;
            box.appendChild(row);
        }
        if (note) {
            const n = document.createElement('div');
            n.textContent = note;
            n.style.cssText = 'font-size:11px;color:#7c2d12;margin-top:6px;word-break:break-all';
            box.appendChild(n);
        }
    }

    async function run() {
        await waitForCard();
        if (TEST) render([], 'Script running, loading prices…');
        const data = await getPrices();
        render(gaps(data), TEST && !data ? 'Could not load prices: ' + (lastError || 'unknown error') : '');
    }

    log('loaded', TEST ? '(test mode)' : '');
    run();
    setInterval(run, REFRESH_MS);
})();
