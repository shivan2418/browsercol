# Colonization (1994): the tax rule, and our classic taxes option

Written 2026-12-17 for #556. This is the rule behind the game option
"Classic taxes" (`model.option.classicTaxes`). It is on by default under the
Classic rules and off under FreeCol's. A game saved before the option existed
keeps FreeCol's random taxes.

**Source.** The numbers come from the decompiled DOS game (GOG v2.0.0.5,
`VICEROY.EXE`, routines 47f0:5be8 and 47f0:3dc8), read in the owner's separate
reverse-engineering project. So this note and the option are not clean-room
work, unlike [col1-tax-observed.md](col1-tax-observed.md) and
[col1-tax-public-sources.md](col1-tax-public-sources.md), which stay as they
were written. No code of the original is copied here or in `freecol/`: only
its rules and numbers are used.

## The rule

**When.** Turns count from 0 in 1492. A nation with a colony has its tax
changed on every turn from 30 on that divides by the interval:

| Years | Computer nations | Discoverer | Explorer | Conquistador | Governor | Viceroy |
|---|---|---|---|---|---|---|
| to 1600 | 18 | 22 | 20 | 18 | 16 | 14 |
| 1601-1700 | 15 | 19 | 17 | 15 | 13 | 11 |
| 1701-1750 | 12 | 16 | 14 | 12 | 10 | 8 |
| from 1751 | 9 | 13 | 11 | 9 | 7 | 5 |

It is the turn number that must divide, not a count since the last change,
which is why the gaps around 1600 and 1700 fit neither interval.

**How much.** Roll 1-1000 and add

- 10 for each percent of rebel sentiment,
- 1 for each 100 gold in the treasury,
- 1 for each colonist,
- 1 for each 30 turns played,

and take off 5 for each percent of tax already paid. Then:

| Roll | Change | The King's reason |
|---|---|---|
| under 100 | down 2-5, not below 0 | a victory |
| 100-649 | +1 | a wedding; after 30 of them, as the next row |
| 650-949 | +2 | a war |
| 950-1099 | +3 or +4 | a Navigation Act |
| 1100 and up | +5 to +8 | a Stamp Act |

**Cap.** 75%, at every level.

## Checked against another decompilation

[ludamad/colonization-dos-decomp](https://github.com/ludamad/colonization-dos-decomp)
(`handle_king_events` in `src/overlays/ovl_04_europe_market.c`, read
2026-12-17) has the same clock, roll, thresholds, sizes, wedding limit and tax
cut. Its repo states no licence, so nothing is copied from it.

## Checked against the measured games

The 46 runs of `tools/col1-blackbox` that kept their saves hold 1,508 tax
changes between consecutive saves, with the rebel sentiment in the same files (u16 at 0x60).

- All 1,508 sizes lie in the range the rule allows for that save's tax,
  sentiment, gold and turn.
- 1,490 fall on a turn the clock names. The other 18 come from elsewhere in
  the game. One is +10 for the human player, which is what the King's frigate
  costs. The rest are +1s of computer nations, which is what their AI pays, in
  tax, when a colony that wants docks buys itself a farmer or fisherman.
- The rule does cut taxes. The measured games never showed it because their
  sentiment was 17-33%, which lifts the roll by 170-330: over all of them the
  rule expects about one cut. A high tax with loyal colonies brings them.
- The shift from +1 to +2 after 1700 in the measured table is the 30
  weddings running out.

## What our option does differently

- Rebel sentiment is each nation's own Sons of Liberty percentage, as the
  player sees it (the average over its colonies). The original uses the human
  player's for every nation, and weighs colonies by size.
- The level is `monarchMeddling` (0-4 for the five levels). A custom level
  above 4 counts as 4.
- Refusing a raise works as in FreeCol: its choice of goods, its boycott and
  its arrears. Computer nations may refuse too; the original's never do.
- With no goods to boycott, the raise is announced without a choice, as in the
  original. (FreeCol's random raises are dropped in that case.)
- FreeCol's other royal actions keep their odds. On a turn with a tax change,
  the King does nothing else.
- The original also adds tax for the King's frigate and for money asked of
  him in Europe. FreeCol gives its frigate free and has no such request, and
  the option leaves that alone. The AI's +1 for a food expert is left out too.
