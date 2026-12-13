#!/usr/bin/env python3
"""Writes film/src/timeline-v2.json for film v2 (the generative branch), like timeline.py does for v1: each beat's
source segments in its take (cuts only skip model and GPU waits and idle time; every rate is 1), the film time each
beat starts at, each take's model-call ledger and local-GPU fill requests (source seconds) from the recorder's events.
VO cue times are kept from the old file.

    python3 -I timeline-v2.py"""
import json
import os

here = os.path.dirname(os.path.abspath(__file__))
path = os.path.join(here, "film", "src", "timeline-v2.json")
old = json.load(open(path)) if os.path.exists(path) else {}
beats = {
    "hook": {"take": "v2-hook", "segs": [[1.5, 4.8, 1], [6.1, 9.0, 1]], "crop": [0, 52, 1440, 848], "px": 1.4},
    "film1": {"take": "v2-film", "segs": [[0.4, 2.7, 1], [4.6, 9.0, 1]], "crop": [0, 52, 1440, 848], "px": 1.4},
    "program": {"take": "v2-film", "segs": [[17.7, 21.9, 1]], "crop": [1048, 52, 392, 848], "px": 2.0},
    "follow": {"take": "v2-film", "segs": [[25.6, 31.2, 1]], "crop": [0, 52, 1440, 848], "px": 1.4},
    "remove": {"take": "v2-remove", "segs": [[0.8, 3.0, 1], [4.9, 7.8, 1], [20.4, 23.0, 1]], "crop": [0, 52, 1440, 848], "px": 1.4},
    "sky": {"take": "v2-sky", "segs": [[1.5, 5.4, 1], [7.0, 9.6, 1], [14.0, 15.6, 1], [40.0, 43.8, 1]], "crop": [0, 52, 1440, 848], "px": 1.4},
    "undo": {"take": "v2-sky", "segs": [[46.4, 49.4, 1], [50.0, 53.4, 1]], "crop": [0, 52, 1440, 848], "px": 1.4},
    "batch": {"take": "v2-film", "segs": [[32.2, 33.9, 1], [35.4, 39.4, 1]], "crop": [0, 52, 1440, 848], "px": 1.4},
}
CARD1, CARD2, END = 2.4, 2.0, 5.6
dur = lambda b: sum((e - a) / r for a, e, r in beats[b]["segs"])
t, cards = 0.0, {}
for n in ["hook", "card1", "film1", "program", "follow", "card2", "remove", "sky", "undo", "batch", "end"]:
    if n in ("card1", "card2", "end"):
        d = {"card1": CARD1, "card2": CARD2, "end": END}[n]
        cards[n], t = [round(t, 2), round(t + d, 2)], t + d
    else:
        beats[n]["at"] = round(t, 2)
        t += dur(n)


def events(take):
    return json.load(open(os.path.join(here, "takes", take, "events.json")))


tl = {
    "fps": 30,
    "duration": round(t, 2),
    "takes": {k: {"w": 1440, "h": 900,
                  "calls": [e["t"] for e in events(k) if e["type"] == "call"],
                  "gen": [[e["t"], next((d["t"] for d in events(k) if d["type"] == "gen-done" and d["t"] > e["t"]), None)]
                          for e in events(k) if e["type"] == "gen"]}
              for k in ["v2-hook", "v2-film", "v2-remove", "v2-sky"]},
    **cards,
    "beats": beats,
    "vo": old.get("vo", {}),
    "music": {"offset": 0.0, "fadeOut": 3.0},
}
json.dump(tl, open(path, "w"), indent=1)
print(f"{tl['duration']} s", {k: v["at"] for k, v in beats.items()}, {k: v for k, v in cards.items()})
print("ledger", {k: v["calls"] for k, v in tl["takes"].items()}, "gpu", tl["takes"]["v2-sky"]["gen"])
