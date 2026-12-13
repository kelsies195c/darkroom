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
    "hook": {"take": "v2-hook", "segs": [[8.7, 9.6, 1], [3.1, 4.4, 1], [5.5, 7.6, 1], [8.3, 9.3, 1]], "crop": APP, "px": 1.4},
    # the same recorded reply, Program tab and Controls tab: the replay ends 1.1 s later in v3-ctl
    "prog": {"take": "v3-prog", "segs": [[0.3, 12.3, 1]], "crop": RACK, "px": 1.2},
    "ctl": {"take": "v3-ctl", "segs": [[1.4, 13.4, 1]], "crop": RACK, "px": 1.2, "with": "prog"},
    # one ask at a time, then all three for a moment (trio: the same takes' last seconds side by side)
    "p90": {"take": "v2-film", "segs": [[0.6, 3.1, 1], [5.7, 8.2, 1]], "crop": APP, "px": 1.6},
    "prm": {"take": "v3-remove", "segs": [[2.4, 4.6, 1], [40.6, 41.8, 1], [42.9, 44.5, 1], [61.5, 63.5, 1]], "crop": APP, "px": 1.6},
    "psky": {"take": "v3-sky", "segs": [[3.6, 6.9, 1], [44.9, 46.9, 1], [48.0, 48.8, 1], [86.6, 88.6, 1]], "crop": APP, "px": 1.6},
    "t90": {"take": "v2-film", "segs": [[8.6, 10.4, 1]], "crop": APP, "px": 1.0},
    "trm": {"take": "v3-remove", "segs": [[63.4, 65.2, 1]], "crop": APP, "px": 1.0, "with": "t90"},
    "tsky": {"take": "v3-sky", "segs": [[88.6, 90.4, 1]], "crop": APP, "px": 1.0, "with": "t90"},
    "follow": {"take": "v3-follow", "segs": [[5.9, 14.5, 1]], "crop": APP, "px": 1.4},
    "batch": {"take": "v2-film", "segs": [[36.6, 38.6, 1], [44.3, 47.2, 1]], "crop": APP, "px": 1.4},
}
CARD1, CARD2, END = 2.2, 2.0, 5.0
dur = lambda b: sum((e - a) / r for a, e, r in beats[b]["segs"])
t, cards = 0.0, {}
for n in ["hook", "card1", "prog", "ctl", "card2", "p90", "prm", "psky", "t90", "trm", "tsky", "follow", "batch", "end"]:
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
    "vo": {"l1": 1.1, "l2": cards["card1"][0] + 0.15, "l3": B("prog") + 3.0, "l4": cards["card2"][0] + 0.15,
           "l5": B("p90") + 1.0, "l5b": B("prm") + 0.6, "l5c": B("psky") + 0.6, "l6": B("follow") + 0.4, "l7": B("batch") + 0.3, "l8": cards["end"][0] + 0.5},
    "music": {"offset": 0.0, "fadeOut": 3.0},
}
json.dump(tl, open(path, "w"), indent=1)
print(f"{tl['duration']} s", {k: v["at"] for k, v in beats.items()}, cards)
print("ledger", {k: v["calls"] for k, v in tl["takes"].items()})
