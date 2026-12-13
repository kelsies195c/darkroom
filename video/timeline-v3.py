#!/usr/bin/env python3
"""Writes film/src/timeline-v3.json for film v3 (OpenUI first): each beat's source segments in its take (cuts only skip
model and GPU waits and idle time; every rate is 1), the film time each beat starts at, the takes' model-call ledgers
and local-GPU requests (source seconds) from the recorder's events, and the voice cues. Beats that play side by side
share a start (`with`).

    python3 -I timeline-v3.py"""
import json
import os

here = os.path.dirname(os.path.abspath(__file__))
path = os.path.join(here, "film", "src", "timeline-v3.json")
APP = [0, 52, 1440, 848]
RACK = [1048, 52, 392, 848]
beats = {
    "hook": {"take": "v2-hook", "segs": [[2.3, 4.8, 1], [6.1, 8.6, 1]], "crop": APP, "px": 1.4},
    # the same recorded reply, Program tab and Controls tab: the replay ends 1.1 s later in v3-ctl
    "prog": {"take": "v3-prog", "segs": [[0.3, 12.3, 1]], "crop": RACK, "px": 1.2},
    "ctl": {"take": "v3-ctl", "segs": [[1.4, 13.4, 1]], "crop": RACK, "px": 1.2, "with": "prog"},
    "p90": {"take": "v2-film", "segs": [[0.4, 16.4, 1]], "crop": APP, "px": 1.4},
    "prm": {"take": "v3-remove", "segs": [[0.8, 4.8, 1], [40.5, 47.0, 1], [59.3, 64.8, 1]], "crop": APP, "px": 1.4, "with": "p90"},
    "psky": {"take": "v3-sky", "segs": [[0.8, 7.2, 1], [44.4, 49.0, 1], [85.4, 90.4, 1]], "crop": APP, "px": 1.4, "with": "p90"},
    "follow": {"take": "v3-follow", "segs": [[5.9, 14.5, 1]], "crop": APP, "px": 1.4},
    "batch": {"take": "v2-film", "segs": [[37.1, 38.6, 1], [41.9, 45.4, 1]], "crop": APP, "px": 1.4},
}
CARD1, CARD2, END = 2.2, 2.0, 5.0
dur = lambda b: sum((e - a) / r for a, e, r in beats[b]["segs"])
t, cards = 0.0, {}
for n in ["hook", "card1", "prog", "ctl", "card2", "p90", "prm", "psky", "follow", "batch", "end"]:
    if n in ("card1", "card2", "end"):
        d = {"card1": CARD1, "card2": CARD2, "end": END}[n]
        cards[n], t = [round(t, 2), round(t + d, 2)], t + d
    elif "with" in beats[n]:
        beats[n]["at"] = beats[beats[n]["with"]]["at"]
        assert abs(dur(n) - dur(beats[n]["with"])) < 0.01, n
    else:
        beats[n]["at"] = round(t, 2)
        t += dur(n)


def events(take):
    return json.load(open(os.path.join(here, "takes", take, "events.json")))


takes = sorted({b["take"] for b in beats.values()})
B = lambda n: beats[n]["at"]
tl = {
    "fps": 30,
    "duration": round(t, 2),
    "takes": {k: {"w": 1440, "h": 900,
                  "calls": [e["t"] for e in events(k) if e["type"] == "call"],
                  "gen": [[e["t"], next((d["t"] for d in events(k) if d["type"] == "gen-done" and d["t"] > e["t"]), None)]
                          for e in events(k) if e["type"] == "gen"]}
              for k in takes},
    **cards,
    "beats": beats,
    # each line starts just after its beat or card
    "vo": {"l1": 0.4, "l2": cards["card1"][0] + 0.15, "l3": B("prog") + 3.0, "l4": cards["card2"][0] + 0.15,
           "l5": B("p90") + 2.0, "l6": B("follow") + 0.4, "l7": B("batch") + 0.3, "l8": cards["end"][0] + 0.5},
    "music": {"offset": 0.0, "fadeOut": 3.0},
}
json.dump(tl, open(path, "w"), indent=1)
print(f"{tl['duration']} s", {k: v["at"] for k, v in beats.items()}, cards)
print("ledger", {k: v["calls"] for k, v in tl["takes"].items()})
