#!/usr/bin/env python3
"""Writes film/src/timeline-v2.json for film v2 (the generative branch), like timeline.py does for v1: each beat's
source segments in its take (cuts only skip model and GPU waits and idle time; every rate is 1), the film time each
beat starts at, each take's model-call ledger and local-GPU fill requests (source seconds) from the recorder's events.
VO cues start just after their beats.

    python3 -I timeline-v2.py"""
import json
import os

here = os.path.dirname(os.path.abspath(__file__))
path = os.path.join(here, "film", "src", "timeline-v2.json")
old = json.load(open(path)) if os.path.exists(path) else {}
beats = {
    "hook": {"take": "v2-hook", "segs": [[1.5, 4.8, 1], [6.1, 9.0, 1]], "crop": [0, 52, 1440, 848], "px": 1.4},
    "film1": {"take": "v2-film", "segs": [[0.4, 2.9, 1], [4.9, 9.3, 1]], "crop": [0, 52, 1440, 848], "px": 1.4},
    "program": {"take": "v2-film", "segs": [[17.8, 22.0, 1]], "crop": [1048, 52, 392, 848], "px": 2.0},
    "follow": {"take": "v2-film", "segs": [[27.6, 29.8, 1], [33.0, 36.0, 1]], "crop": [0, 52, 1440, 848], "px": 1.4},
    "remove": {"take": "v2-remove", "segs": [[0.8, 3.3, 1], [4.6, 6.2, 1], [34.0, 39.2, 1]], "crop": [0, 52, 1440, 848], "px": 1.4},
    "sky": {"take": "v2-sky", "segs": [[1.5, 5.4, 1], [7.0, 9.6, 1], [18.3, 19.9, 1], [50.9, 53.9, 1]], "crop": [0, 52, 1440, 848], "px": 1.4},
    "undo": {"take": "v2-sky", "segs": [[57.1, 59.9, 1], [60.7, 63.7, 1]], "crop": [0, 52, 1440, 848], "px": 1.4},
    "batch": {"take": "v2-film", "segs": [[37.1, 38.6, 1], [41.9, 45.4, 1]], "crop": [0, 52, 1440, 848], "px": 1.4},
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
    # each line starts just after its beat or card
    "vo": {"l1": 0.4, "l2": cards["card1"][0] + 0.15, "l3": beats["film1"]["at"] + 0.2, "l4": beats["program"]["at"] + 0.2,
           "l5": beats["follow"]["at"] + 0.4, "l6": cards["card2"][0] + 0.15, "l7": beats["remove"]["at"] + 0.4,
           "l8": beats["sky"]["at"] + 0.5, "l9": beats["undo"]["at"] + 0.3, "l10": beats["batch"]["at"] + 0.3,
           "l11": cards["end"][0] + 0.5},
    "music": {"offset": 0.0, "fadeOut": 3.0},
}
json.dump(tl, open(path, "w"), indent=1)
print(f"{tl['duration']} s", {k: v["at"] for k, v in beats.items()}, {k: v for k, v in cards.items()})
print("ledger", {k: v["calls"] for k, v in tl["takes"].items()}, "gpu", tl["takes"]["v2-sky"]["gen"])
