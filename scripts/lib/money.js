'use strict';
/**
 * The one place a customer-facing dollar amount is formatted (owner, 21 Dec 2026:
 * "when u put prices u need to add a + sign like $450+").
 *
 *   money(450)      "$450"    a fixed price (a game, the weekend rate, a flat takedown, a deposit)
 *   fromMoney(450)  "$450+"   a STARTING price: every "from" price shown to a customer uses this
 *   fromRange(a,b)  "$700 to $1,850+"   a range of starting prices: the plus sits on the top end
 *
 * Pure, no requires: the Pages Functions bundle and the generators both load it.
 * JSON-LD price fields never use it (they stay plain numbers).
 */
const money = (n) => `$${Math.round(Number(n)).toLocaleString('en-US')}`;
const fromMoney = (n) => `${money(n)}+`;
const fromRange = (lo, hi, sep = ' to ') => `${money(lo)}${sep}${fromMoney(hi)}`;

module.exports = { money, fromMoney, fromRange };
