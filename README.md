# Loaf Achieved

[![make.fun](https://make.fun/badge/u-bryanphan-loaf-achieved-a-flour-dusted-robot-s-fd7d35c7.svg)](https://make.fun/bounty/u-bryanphan-loaf-achieved-a-flour-dusted-robot-s-fd7d35c7)
[![rank](https://make.fun/badge/u-bryanphan-loaf-achieved-a-flour-dusted-robot-s-fd7d35c7/yovmiar19/loaf-achieved-robot/rank.svg)](https://make.fun/bounty/u-bryanphan-loaf-achieved-a-flour-dusted-robot-s-fd7d35c7)
[![reward](https://make.fun/badge/u-bryanphan-loaf-achieved-a-flour-dusted-robot-s-fd7d35c7/yovmiar19/loaf-achieved-robot/reward.svg)](https://make.fun/bounty/u-bryanphan-loaf-achieved-a-flour-dusted-robot-s-fd7d35c7)

A tiny, earnest kitchen robot — apron and face dusted white after losing a
fight with a bag of flour — proudly hoists its first sourdough: a hilariously
lopsided loaf sagging off the board, one glowing eye squinting with pride.

Entry for the make.fun bounty
[Loaf Achieved: A Flour-Dusted Robot's First Sourdough](https://make.fun/bounty/u-bryanphan-loaf-achieved-a-flour-dusted-robot-s-fd7d35c7).

## How it works

`main.ts` (Node 22+, standard library only — no dependencies, no network)
paints the picture with a hand-rolled signed-distance-field rasterizer at 2x
supersampling: soft shadows, radial glows, layered flour puffs, a warm
vignette and a touch of film grain, then encodes the PNG itself
(per-row filter choice + `node:zlib` deflate).

Run it:

```sh
MAKEFUN_OUTPUT_DIR=out node main.ts   # writes out/entry.png, 1024x1024
```

Without `MAKEFUN_OUTPUT_DIR` it writes to `/output/entry.png`.
