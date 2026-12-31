# ADR-0010: a dated goal leaves the savings on its date

## Problem

A dated goal (school, college, a wedding) was part of the FIRE number, held at its due-year price,
and never paid out. The money stayed in the savings and kept earning until the FIRE date, so dates
were too early. This was the optimistic direction.

## Decision

Each goal is in exactly one of two places at year `t`:

- still to be paid (due at or after `t`): in the FIRE number, at its price at `t`;
- paid (due before `t`): out of the savings, with the growth that money would have earned.

The solver reads `need + goals paid`, which is the same test as `savings - goals paid >= need`, and
lets every consumer of the target schedule pick up the rule. Screens show the need and the savings
net of goals paid. Returns a scenario or a Monte Carlo path perturbs do not change the growth of
goals already paid; that growth is at the plan's own returns.

When savings cannot cover a goal on its date the rest is treated as borrowed at the plan's return
and repaid from later savings, and the screen says so (`goalShortfalls`).

## Limits

- A goal is paid from all savings, including money locked until 60 (PPF, NPS).
- Lean and Fat numbers hold no unpaid goals, as before. They do pay the goals that fall before them.
- A single member's own FIRE age leaves household goals out, as before.
