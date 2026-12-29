# eUK market scripts

Two separate userscripts for eRepublik. Install either or both.

- **eUK Market Gap Alert** (`uk-market-gap.user.js`): warns on the home page when UK prices are too high.
- **Global Top 3 Prices** (`global-top3.user.js`): shows the 3 cheapest offers in the world on every marketplace page.

# eUK Market Gap Alert

Userscript for eRepublik. It shows a box under Daily Challenge on the home page when UK market prices are well above the cheapest in the world:

| Item | Shown when the UK price is above the global best by |
|---|---|
| Q5 food | 10% |
| Q7 weapons | 5% |
| Q1 houses | 5% |

Prices come from service.erepublik.tools and are refreshed at most every 10 minutes.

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
