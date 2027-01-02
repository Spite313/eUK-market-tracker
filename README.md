# eRepublik scripts

Separate userscripts for eRepublik. Install any of them.

- **eUK Market Gap Alert** (`uk-market-gap.user.js`): warns on the home page when UK prices are too high.
- **Global Top 3 Prices** (`global-top3.user.js`): shows the 3 cheapest offers in the world on every marketplace page.
- **Power Spin Log** (`erep-power-spin-log.user.js`): logs your Power Spin prizes and works out the odds.

# eUK Market Gap Alert

Userscript for eRepublik. It shows a box under Daily Challenge on the home page when UK market prices are well above the cheapest in the world:

| Item | Shown when the UK price is above the global best by |
|---|---|
| Q5 food | 10% |
| Q7 weapons | 5% |
| Q1 houses | 5% |

Prices come from service.erepublik.tools and are refreshed at most every 10 minutes, and only while the page is in view. If you also use Global Top 3 Prices, the two scripts share the prices they load.

## Install or update

1. Install the [Tampermonkey](https://www.tampermonkey.net/) browser extension.
2. Open [uk-market-gap.user.js](https://raw.githubusercontent.com/Spite313/eUK-market-tracker/main/uk-market-gap.user.js). Tampermonkey shows an install page.
3. Press **Install** (or **Update**).
4. Open the [eRepublik home page](https://www.erepublik.com/en). If prices are fine, no box appears.

To check that it works, open `https://www.erepublik.com/en?gaptest`, which shows the box whatever the prices are.

# Global Top 3 Prices

On the marketplace, a box above the offers lists the 3 cheapest offers in the world for the product and quality you are viewing, with country, amount and price. Click a row to open that offer.

**Food:** a second list above it shows the 3 cheapest offers per energy across all qualities (Q1 restores 2 energy, Q2 4, Q3 6, Q4 8, Q5 10, Q6 12, Q7 20).

**✈ Fly:** the first press finds the cheapest region that country currently holds (the nearer one if costs are equal; regions occupied by others are skipped) and shows its distance and cost. The second press flies there and opens the offer. It pays with currency, never moving tickets, and nothing moves without both presses. There is no button if you are already in that country, or for your own country if it has no regions.

Prices come from service.erepublik.tools, which can be a few minutes behind the game. Its global list leaves out countries with no regions, because only their own citizens can buy there. The script adds offers from your own citizenship country, so you see everything you can buy and nothing you can't.

## Install or update

1. Install the [Tampermonkey](https://www.tampermonkey.net/) browser extension.
2. Open [global-top3.user.js](https://raw.githubusercontent.com/Spite313/eUK-market-tracker/main/global-top3.user.js). Tampermonkey shows an install page.
3. Press **Install** (or **Update**).
4. Open [UK food raw materials](https://www.erepublik.com/en/economy/marketplace#29/7/1). The box appears above the offers.
5. Open [Q5 food](https://www.erepublik.com/en/economy/marketplace#29/1/5). The per-energy list appears at the top.

# Power Spin Log

Logs every Power Spin you make and shows how often each prize comes up, the jackpots per day, and whether there is any pattern. It never spins for you and asks the game for nothing: it reads the results as you spin.

**Sharing:** the first time you open the wheel it asks whether to share your spins. If you press Yes, each spin is sent to a shared Google Sheet with your player id, the prize, cost and time. Your CC balance is never sent. You can then see everyone's results, without player ids. You can stop at any time in the panel.

## Install or update

1. Install the [Tampermonkey](https://www.tampermonkey.net/) browser extension.
2. Open [erep-power-spin-log.user.js](https://raw.githubusercontent.com/Spite313/eUK-market-tracker/main/erep-power-spin-log.user.js). Tampermonkey shows an install page.
3. Press **Install** (or **Update**).
4. On the last two days of the month (game time), a "Spin log" button appears at the bottom left of the [home page](https://www.erepublik.com/en). Open the wheel and press **Yes, share**. Then spin as normal.

The rest of the month the script stays out of sight. To see the log then, open any eRepublik page, press the Tampermonkey icon and choose **Open the spin log**.
