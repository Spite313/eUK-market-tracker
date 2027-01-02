// ==UserScript==
// @name         eRepublik Global Top 3 Prices
// @namespace    lux-angelos
// @version      1.1.1
// @description  Marketplace: shows the 3 cheapest offers in the world for the product you are looking at, the 3 cheapest foods per energy, and a button to fly there.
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
    const FOOD = 1;
    const ENERGY = { 1: 2, 2: 4, 3: 6, 4: 8, 5: 10, 6: 12, 7: 20 };   // energy restored by one unit of each food quality
    const SHOW = 3;
    const CONFIRM_MS = 15 * 1000;         // how long a flight price waits for the second press
    const CACHE_MS = 2 * 60 * 1000;       // the site itself updates every 2 minutes
    const BOX_ID = 'erep-global-top3';

    const page = typeof unsafeWindow !== 'undefined' ? unsafeWindow : window;
    const cache = new Map();              // "market/industry/quality" -> { time, promise }
    let shownKey = null;

    // The game's address is #country/industry/quality, the same ids erepublik.tools uses.
    // Food with no quality chosen gives quality 0: only the per-energy list is shown.
    function currentProduct() {
        const [, industry, quality] = location.hash.replace(/^#\/?/, '').split('/').map(Number);
        if (!industry) return null;
        const q = quality || (RAW.includes(industry) ? 1 : 0);
        return q || industry === FOOD ? { industry, quality: q, key: `${industry}/${q}` } : null;
    }

    // 0 = the global list. It leaves out countries with no regions, because only their own citizens can buy there.
    // So the viewer's own country is added: offers already in the global list are merged by id.
    const citizen = () => { try { return page.erepublik.citizen || {}; } catch (e) { return {}; } };
    const ownCountry = () => Number(citizen().citizenshipCountryId) || 0;
    const markets = () => ownCountry() ? [0, ownCountry()] : [0];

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

    // Resolves to the reply's { offers, best }, or null if the request failed.
    // For food, "best" holds the cheapest price of every quality: { 1: {gross}, ... 7: {gross} }.
    const request = path => new Promise(resolve => {
        GM_xmlhttpRequest({
            method: 'GET', url: API + path, timeout: 15000,
            onload: r => {
                try {
                    const d = JSON.parse(r.responseText);
                    if (d.status !== 'ok' || !Array.isArray(d.offers)) return resolve(null);
                    const best = d.info && d.info.misc || null;
                    sharedPut(path, d.offers, best);
                    resolve({ offers: d.offers, best });
                } catch (e) { resolve(null); }
            },
            onerror: () => resolve(null),
            ontimeout: () => resolve(null),
        });
    });

    function getMarket(market, industry, quality) {
        const path = `${market}/${industry}/${quality}`;
        const hit = cache.get(path);
        if (hit && Date.now() - hit.time < CACHE_MS) return hit.promise;
        const shared = sharedGet(path, CACHE_MS);
        const promise = shared ? Promise.resolve(shared) : request(path);
        cache.set(path, { time: shared ? shared.time : Date.now(), promise });
        promise.then(d => { if (!d) cache.delete(path); });   // retry next time
        return promise;
    }

    // All offers the viewer can buy for one product: { offers, best: [per market], partial }, or null.
    async function getProduct(industry, quality) {
        const replies = await Promise.all(markets().map(m => getMarket(m, industry, quality)));
        const [world, own] = replies;
        if (!world) return null;          // no global list, nothing worth showing
        const byId = new Map();
        // Own-country offers go in first; if one is also in the global list, that copy replaces it.
        // So "local" is left only on offers from a country with no regions, where there is nowhere to fly to.
        for (const o of own ? own.offers : []) byId.set(o.id, { ...o, quality, local: true });
        for (const o of world.offers) byId.set(o.id, { ...o, quality, local: false });
        return {
            offers: [...byId.values()].filter(o => o.gross > 0),
            best: replies.filter(Boolean).map(x => x.best),
            partial: replies.includes(null),
        };
    }

    const top = (offers, value) => [...offers].sort((a, b) => value(a) - value(b)).slice(0, SHOW);

    async function topByPrice(industry, quality) {
        const d = await getProduct(industry, quality);
        return d && { offers: top(d.offers, o => o.gross), partial: d.partial };
    }

    const perEnergy = o => o.gross / ENERGY[o.quality];

    // The 3 best offers must come from the 3 qualities whose cheapest offer is best value,
    // so only those qualities are loaded, not all seven.
    async function topByEnergy(quality) {
        const first = await getProduct(FOOD, quality || 1);
        if (!first) return null;
        const bestValue = q => Math.min(...first.best.map(b => b && b[q] && b[q].gross > 0 ? b[q].gross / ENERGY[q] : Infinity));
        let qualities = Object.keys(ENERGY).map(Number);
        if (first.best[0]) qualities = qualities.filter(q => bestValue(q) < Infinity).sort((a, b) => bestValue(a) - bestValue(b)).slice(0, SHOW);
        const all = await Promise.all(qualities.map(q => getProduct(FOOD, q)));
        return {
            offers: top(all.flatMap(d => d ? d.offers : []), perEnergy),
            partial: first.partial || all.some(d => !d || d.partial),
        };
    }

    // ---- Flying. Only ever runs from a press on a ✈ button; pays with currency, never moving tickets. ----

    async function gamePost(action, fields) {
        const lang = location.pathname.split('/')[1] || 'en';
        const token = page.csrfToken || (page.SERVER_DATA && page.SERVER_DATA.csrfToken);
        if (!token) throw new Error('game token not found');
        const r = await fetch(`/${lang}/main/${action}`, {
            method: 'POST',
            credentials: 'same-origin',
            headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'X-Requested-With': 'XMLHttpRequest' },
            body: new URLSearchParams({ ...fields, _token: token }).toString(),
        });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const d = await r.json();
        if (!d || d.error) throw Object.assign(new Error(d && typeof d.message === 'string' && d.message || 'refused by the game'), { refused: true });
        return d;
    }

    // Cheapest region to fly to in a country; the nearer one if costs are equal.
    // The game's list also holds the country's own regions that others occupy. You can't buy there,
    // so only regions whose current owner (countryId) is that country count.
    async function cheapestRegion(countryId) {
        const d = await gamePost('travelData', { check: 'getCountryRegions', countryId, holdingId: 0, regionId: 0 });
        const held = Object.values(d.regions || {}).filter(x => x && x.id && Number(x.countryId) === Number(countryId));
        if (!held.length) throw new Error(`${countryName(countryId)} holds no region you can fly to`);
        const priced = held.filter(x => x.cost !== null && x.cost !== '' && Number.isFinite(Number(x.cost)));
        if (!priced.length) throw new Error('the game gave no travel price');
        const km = x => Number.isFinite(Number(x.distanceInKm)) ? Number(x.distanceInKm) : Infinity;
        const best = priced.sort((a, b) => a.cost - b.cost || km(a) - km(b))[0];
        if (best.canMove === false) throw new Error(`you can't afford it (${best.name}, ${fmt(Number(best.cost))} cc)`);
        return best;
    }

    // First press looks up the region and price, second press flies and opens the offer.
    function flyButton(offer) {
        const label = '✈ Fly';
        const b = el('button', 'gt-fly', label);
        b.type = 'button';
        b.title = `Find the cheapest region in ${countryName(offer.country_id)} to fly to`;
        let region = null, timer = 0;
        const reset = () => { region = null; b.textContent = label; b.classList.remove('gt-confirm'); b.disabled = false; };
        const fail = e => { region = null; b.classList.remove('gt-confirm'); b.textContent = `Failed: ${e.message}`; b.disabled = false; timer = setTimeout(reset, 6000); };
        b.addEventListener('click', async () => {
            clearTimeout(timer);
            b.disabled = true;
            if (!region) {
                b.textContent = 'Checking…';
                try {
                    const found = await cheapestRegion(offer.country_id);
                    region = found;
                    const km = Number(found.distanceInKm);
                    b.textContent = `Fly to ${found.name}${km ? `, ${fmt(Math.round(km))} km` : ''}, ${fmt(Number(found.cost))} cc?`;
                    b.classList.add('gt-confirm');
                    b.disabled = false;
                    timer = setTimeout(reset, CONFIRM_MS);
                } catch (e) { fail(e); }
                return;
            }
            b.textContent = 'Flying…';
            try {
                await gamePost('travel', {
                    check: 'moveAction', travelMethod: 'currencyOnly', inRegionId: region.id, toCountryId: offer.country_id,
                });
                location.href = offerUrl(offer);
            } catch (e) {
                // no clear answer: the move may have gone through, so don't invite a second one
                if (e.refused) fail(e);
                else b.textContent = 'No clear answer. Reload to see where you are';
            }
        });
        return b;
    }

    const offerUrl = o => `https://www.erepublik.com/en/economy/marketplace/offer/${o.id}`;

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
#${BOX_ID} .gt-row:hover { background: #f6fbfd; }
#${BOX_ID} .gt-link { flex: 1; display: flex; align-items: center; gap: 10px; color: inherit; text-decoration: none; }
#${BOX_ID} .gt-list + .gt-list { border-top: 1px solid #c5e4ee; }
#${BOX_ID} .gt-energy { width: 120px; text-align: right; font-weight: 700; }
#${BOX_ID} .gt-side { min-width: 64px; text-align: right; }
#${BOX_ID} .gt-fly { padding: 4px 10px; border: 0; border-radius: 4px; background: #4a90b8; color: #fff; font: 700 12px Arial, Helvetica, sans-serif; cursor: pointer; }
#${BOX_ID} .gt-fly.gt-confirm { background: #d9822b; }
#${BOX_ID} .gt-fly:disabled { opacity: .6; cursor: default; }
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

    const fmt = (n, min = 0, max = 2) => n.toLocaleString('en-GB', { minimumFractionDigits: min, maximumFractionDigits: max });

    function offerRow(o, energy) {
        const row = el('div', 'gt-row');
        const link = el('a', 'gt-link');
        link.href = offerUrl(o);
        link.target = '_blank';
        const country = el('span', 'gt-country');
        const flag = el('img');
        flag.alt = '';
        flag.onerror = () => flag.remove();
        flag.src = `https://static.erepublik.tools/assets/img/erepublik/country/${o.country_id}.gif`;
        country.append(flag, countryName(o.country_id));
        link.append(country);
        if (energy) link.append(el('span', '', `Q${o.quality}`));
        link.append(el('span', 'gt-amount', `${fmt(o.amount)} for sale`), el('span', 'gt-price', fmt(o.gross, 2)));
        if (energy) link.append(el('span', 'gt-energy', `${fmt(perEnergy(o), 3, 3)} / energy`));
        const side = el('span', 'gt-side');
        if (o.country_id === Number(citizen().countryLocationId)) side.textContent = 'You’re here';
        else if (!o.local) side.append(flyButton(o));
        row.append(link, side);
        return row;
    }

    // One titled list, which fills itself in when its prices arrive.
    function section(title, promise, energy) {
        const box = el('div', 'gt-list');
        const head = el('div', 'gt-head', title);
        box.append(head, el('div', 'gt-row', 'Loading…'));
        promise.catch(() => null).then(res => {
            const rows = (res ? res.offers : []).map(o => offerRow(o, energy));
            const note = !res ? 'Could not load prices from erepublik.tools.'
                : res.partial ? 'Some prices did not load, so this may be incomplete.'
                    : !rows.length ? 'None for sale anywhere.' : '';
            if (note) rows.push(el('div', 'gt-row', note));
            box.replaceChildren(head, ...rows);
        });
        return box;
    }

    function update() {
        const p = currentProduct();
        if (!p) {
            const old = document.getElementById(BOX_ID);
            if (old) old.remove();
            shownKey = null;
            return;
        }
        const box = place();
        if (!box || p.key === shownKey) return;
        shownKey = p.key;
        const lists = [];
        if (p.industry === FOOD) lists.push(section('Cheapest food per energy, any quality', topByEnergy(p.quality), true));
        if (p.quality) lists.push(section(p.industry === FOOD ? `Cheapest Q${p.quality} food` : 'Cheapest in the world', topByPrice(p.industry, p.quality), false));
        box.replaceChildren(...lists);
    }

    // The game changes product without reloading, so check the address twice a second.
    // This only looks at the page; prices are requested when the product changes.
    update();
    setInterval(update, 500);
})();
