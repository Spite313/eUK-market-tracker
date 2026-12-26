// ==UserScript==
// @name         eRepublik Global Top 3 Prices
// @namespace    lux-angelos
// @version      1.0
// @description  Marketplace: shows the 3 cheapest offers in the world for the product you are looking at.
// @match        https://www.erepublik.com/*/economy/marketplace*
// @grant        GM_xmlhttpRequest
// @grant        unsafeWindow
// @connect      service.erepublik.tools
// @run-at       document-idle
// ==/UserScript==

(function () {
    'use strict';

    const API = 'https://service.erepublik.tools/api/v1/market/item/';
    const RAW = [7, 12, 17, 24];          // raw materials only come in one quality
    const SHOW = 3;
    const CACHE_MS = 2 * 60 * 1000;       // the site itself updates every 2 minutes
    const BOX_ID = 'erep-global-top3';

    const page = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
    const cache = new Map();              // "industry/quality" -> { time, promise }
    let shownKey = null;

    // The game's address is #country/industry/quality, the same ids erepublik.tools uses.
    function currentProduct() {
        const [, industry, quality] = location.hash.replace(/^#\/?/, '').split('/').map(Number);
        if (!industry) return null;
        const q = quality || (RAW.includes(industry) ? 1 : 0);
        return q ? `${industry}/${q}` : null;
    }

    // 0 = the global list. It leaves out countries with no regions, because only their own citizens can buy there.
    // So the viewer's own country is added: offers already in the global list are merged by id.
    function markets() {
        let own = 0;
        try { own = Number(page.erepublik.citizen.citizenshipCountryId) || 0; } catch (e) { /* global list only */ }
        return own ? [0, own] : [0];
    }

    // Resolves to the offers list, or null if the request failed.
    const getOffers = (market, key) => new Promise(resolve => {
        GM_xmlhttpRequest({
            method: 'GET', url: `${API}${market}/${key}`, timeout: 15000,
            onload: r => {
                try {
                    const d = JSON.parse(r.responseText);
                    resolve(d.status === 'ok' && Array.isArray(d.offers) ? d.offers : null);
                } catch (e) { resolve(null); }
            },
            onerror: () => resolve(null),
            ontimeout: () => resolve(null),
        });
    });

    async function fetchTop(key) {
        const lists = await Promise.all(markets().map(m => getOffers(m, key)));
        if (!lists[0]) return null;       // no global list, nothing worth showing
        const byId = new Map(lists.flatMap(l => l || []).filter(o => o.gross > 0).map(o => [o.id, o]));
        return {
            offers: [...byId.values()].sort((a, b) => a.gross - b.gross).slice(0, SHOW),
            partial: lists.includes(null),
        };
    }

    function getTop(key) {
        const hit = cache.get(key);
        if (hit && Date.now() - hit.time < CACHE_MS) return hit.promise;
        const promise = fetchTop(key);
        cache.set(key, { time: Date.now(), promise });
        promise.then(top => { if (!top || top.partial) cache.delete(key); });   // retry next time
        return promise;
    }

    function countryName(id) {
        try { return page.erepublik.info.countries[id].name || `Country ${id}`; }
        catch (e) { return `Country ${id}`; }
    }

    const el = (tag, cls, text) => {
        const e = document.createElement(tag);
        if (cls) e.className = cls;
        if (text !== undefined) e.textContent = text;
        return e;
    };

    function addStyle() {
        if (document.getElementById(BOX_ID + '-css')) return;
        const st = el('style', '', `
#${BOX_ID} { margin: 10px 16px; border: 1px solid #c5e4ee; border-radius: 4px; background: #eaf5fb;
  font-family: Arial, Helvetica, sans-serif; font-size: 13px; color: #5a5a5a; text-align: left; }
#${BOX_ID} .gt-head { padding: 7px 12px; font-weight: 700; color: #5bb0c9; }
#${BOX_ID} .gt-row { display: flex; align-items: center; gap: 10px; padding: 7px 12px; background: #fff;
  border-top: 1px solid #e0eff5; color: #5a5a5a; text-decoration: none; }
#${BOX_ID} a.gt-row:hover { background: #f6fbfd; }
#${BOX_ID} .gt-country { flex: 1; display: flex; align-items: center; gap: 6px; color: #3c8fb9; }
#${BOX_ID} .gt-amount { width: 110px; text-align: right; color: #888; }
#${BOX_ID} .gt-price { width: 100px; text-align: right; font-weight: 700; }`);
        st.id = BOX_ID + '-css';
        document.head.appendChild(st);
    }

    // Keeps the box directly above the offers table (the game redraws this part of the page).
    function place() {
        const table = document.querySelector('.list_products');
        const root = document.getElementById('marketplace');
        if (!table && !root) return null;
        addStyle();
        let box = document.getElementById(BOX_ID);
        if (!box) { box = el('div'); box.id = BOX_ID; shownKey = null; }
        if (table) { if (table.previousElementSibling !== box) table.before(box); }
        else if (!box.isConnected) root.append(box);
        return box;
    }

    const fmt = n => n.toLocaleString('en-GB', { maximumFractionDigits: 2 });

    function render(box, top, message) {
        const parts = [el('div', 'gt-head', 'Cheapest in the world')];
        for (const o of top ? top.offers : []) {
            const row = el('a', 'gt-row');
            row.href = `https://www.erepublik.com/en/economy/marketplace/offer/${o.id}`;
            row.target = '_blank';
            const country = el('span', 'gt-country');
            const flag = el('img');
            flag.alt = '';
            flag.onerror = () => flag.remove();
            flag.src = `https://static.erepublik.tools/assets/img/erepublik/country/${o.country_id}.gif`;
            country.append(flag, countryName(o.country_id));
            row.append(country, el('span', 'gt-amount', `${fmt(o.amount)} for sale`), el('span', 'gt-price', fmt(o.gross)));
            parts.push(row);
        }
        if (message) parts.push(el('div', 'gt-row', message));
        box.replaceChildren(...parts);
    }

    async function update() {
        const key = currentProduct();
        if (!key) {
            const old = document.getElementById(BOX_ID);
            if (old) old.remove();
            shownKey = null;
            return;
        }
        const box = place();
        if (!box || key === shownKey) return;
        shownKey = key;
        render(box, null, 'Loading…');
        const top = await getTop(key);
        if (shownKey !== key || !box.isConnected) return;    // moved on to another product meanwhile
        render(box, top,
            !top ? 'Could not load prices from erepublik.tools.'
                : top.partial ? 'Prices from your own country did not load, so this may be incomplete.'
                    : !top.offers.length ? 'None for sale anywhere.' : '');
    }

    // The game changes product without reloading, so check the address twice a second.
    // This only looks at the page; prices are requested when the product changes.
    update();
    setInterval(update, 500);
})();
