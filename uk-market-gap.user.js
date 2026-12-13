// ==UserScript==
// @name         eUK Market Gap Alert
// @namespace    lux-angelos
// @version      1.2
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

    const getJson = url => new Promise(resolve => {
        GM_xmlhttpRequest({
            method: 'GET', url, timeout: 15000,
            onload: r => { try { resolve(JSON.parse(r.responseText)); } catch (e) { resolve(null); } },
            onerror: () => resolve(null),
            ontimeout: () => resolve(null),
        });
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
        if (cached && Date.now() - cached.time < REFRESH_MS) return cached;
        const fresh = await fetchPrices();
        if (fresh) { GM_setValue('prices', fresh); return fresh; }
        return cached;
    }

    // Items where the UK is more than the allowed % above the global best.
    // Test mode: open erepublik.com/en?gaptest to show the box with all three items regardless of thresholds.
    const TEST = /[?&]gaptest\b/.test(location.search);
    const gaps = data => (data ? data.items : []).filter(i =>
        i.global && (TEST || i.uk === null || i.uk > i.global * (1 + i.limit)));

    function findAnchor() {
        const sidebar = document.querySelector('.sidebar');
        if (!sidebar) return null;
        const containers = [...sidebar.querySelectorAll('.sidebar_container')];
        const daily = containers.find(c => /daily challenge/i.test(c.textContent));
        return { sidebar, after: daily || containers[0] || null };
    }

    function render(list) {
        let box = document.getElementById(BOX_ID);
        if (!list.length) { if (box) box.remove(); return; }

        const anchor = findAnchor();
        if (!anchor) return;
        if (!box) {
            box = document.createElement('div');
            box.id = BOX_ID;
            box.className = 'sidebar_container';
            box.style.cssText = 'padding:10px 12px;background:#fff4e5;border-left:4px solid #e8590c;font:13px Arial,sans-serif;color:#333';
            if (anchor.after) anchor.after.insertAdjacentElement('afterend', box);
            else anchor.sidebar.prepend(box);
        }

        box.textContent = '';
        const title = document.createElement('div');
        title.textContent = TEST ? '🧪 TEST – UK vs global prices' : '⚠ UK market above global';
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
    }

    async function run() {
        if (!document.querySelector('.sidebar')) return;   // pages without the left sidebar
        render(gaps(await getPrices()));
    }

    run();
    setInterval(run, REFRESH_MS);
})();
