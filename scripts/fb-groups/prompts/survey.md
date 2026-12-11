## Today: the group survey. You READ only; you post nothing and open no composer.
1. Open https://www.facebook.com/groups/joins/ (Your groups) and scroll until the whole list of groups she is a member of is loaded.
2. A group that is plainly not Memphis-area by its name (Memphis, Germantown, Collierville, Bartlett, Cordova, Arlington, Lakeland, Millington, Olive Branch, Southaven, Horn Lake, Hernando, the Mid-South) is listed without opening it: `"local": false, "business_posts": "no", "rules": "not Memphis-area by name"`.
3. Every other group (at most 30, the largest first): open its About page and its rules (the "About" tab; pinned or "Featured" rules posts). Decide, from what the rules MEAN:
   - `business_posts`: "yes" only if the rules allow a local business to post about its own services in the main feed (outright, or on a stated day), or say nothing against it AND you can see other local businesses posting there. "no" if they forbid business or self-promotion posts, allow it only in comments or a pinned thread (we never comment), or need a paid sponsor slot. "unclear" for anything else. Unclear groups are never posted in.
   - `promo_weekday`: the one weekday business posts are allowed ("friday"), or null when any day is fine.
   - `promo_nth`: when the rules allow it only on one weekday of the month ("the first Friday" = 1, "the last Friday" is not a number: use "unclear" for business_posts), the week number 1 to 5; else null.
   - `min_days`: the fewest days between two business posts the rules allow (e.g. "once a month" = 30), or null when they say nothing.
   - `audience`: who the members mostly are: parents, neighbours, buy-sell, business, church, realtors or mixed.
4. Print one line per group, in this exact shape:
GROUP {"url":"https://www.facebook.com/groups/<id-or-name>/","name":"<group name>","members":<number or null>,"local":true,"business_posts":"yes","promo_weekday":null,"promo_nth":null,"min_days":null,"audience":"parents","rules":"<one line in your own words: what the rules say about business posts>"}
5. Last line: `RESULT: surveyed <n> groups, <k> local groups allow business posts`
