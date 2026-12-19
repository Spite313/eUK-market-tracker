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
