#!/usr/bin/env python3
"""Writes film/src/timeline.json: each beat's source segments in its take (cuts only skip model waits and idle
time; every rate is 1), the film time each beat starts at, and each take's model-call ledger (source seconds) from
the recorder's events, so the MODEL CALLS counter is never typed by hand. VO cue times are kept from the old file.

    python3 -I timeline.py"""
import json
import os

here = os.path.dirname(os.path.abspath(__file__))
path = os.path.join(here, "film", "src", "timeline.json")
old = json.load(open(path)) if os.path.exists(path) else {}
beats = {
    "hook": {"take": "hook", "segs": [[1.9, 4.4, 1], [5.6, 9.0, 1]], "crop": [236, 52, 1204, 800], "px": 1.6},
    "film1": {"take": "film", "segs": [[0.3, 3.1, 1], [4.8, 9.0, 1]], "crop": [236, 52, 1204, 848], "px": 1.6},
    "program": {"take": "film", "segs": [[14.5, 19.5, 1]], "crop": [1048, 52, 392, 848], "px": 2.0},
    "follow": {"take": "film", "segs": [[22.0, 29.0, 1]], "crop": [236, 52, 1204, 848], "px": 1.6},
    "rackA": {"take": "film", "segs": [[3.2, 8.7, 1]], "crop": [1048, 52, 392, 848], "px": 1.6},
    "rackB": {"take": "teal", "segs": [[5.6, 11.1, 1]], "crop": [1048, 52, 392, 848], "px": 1.6},
    "wipe": {"take": "teal", "segs": [[10.6, 16.6, 1]], "crop": [236, 52, 1204, 800], "px": 1.6},
    "batch": {"take": "film", "segs": [[29.5, 35.5, 1]], "crop": [236, 52, 1204, 800], "px": 1.6},
    "phone": {"take": "phone", "segs": [[0.3, 3.6, 1], [5.4, 9.2, 1]], "crop": [0, 0, 390, 844], "px": 1.2},
    "export": {"take": "teal", "segs": [[19.5, 23.9, 1]], "crop": [236, 52, 1204, 800], "px": 1.6},
}
CARD1, END = 2.4, 5.6
dur = lambda b: sum((e - a) / r for a, e, r in beats[b]["segs"])
t, card1, end = 0.0, None, None
for n in ["hook", "card1", "film1", "program", "follow", "racks", "wipe", "batch", "phone", "export", "end"]:
    if n == "card1":
        card1, t = [round(t, 2), round(t + CARD1, 2)], t + CARD1
    elif n == "end":
        end, t = [round(t, 2), round(t + END, 2)], t + END
    elif n == "racks":
        beats["rackA"]["at"] = beats["rackB"]["at"] = round(t, 2)
        t += dur("rackA")
    else:
        beats[n]["at"] = round(t, 2)
        t += dur(n)
takes = {"hook": [1440, 900], "film": [1440, 900], "teal": [1440, 900], "phone": [390, 844]}
tl = {
    "fps": 30,
    "duration": round(t, 2),
    "takes": {k: {"w": w, "h": h, "calls": [e["t"] for e in json.load(open(os.path.join(here, "takes", k, "events.json"))) if e["type"] == "call"]} for k, (w, h) in takes.items()},
    "card1": card1,
    "end": end,
    "beats": beats,
    "vo": old.get("vo", {}),
    "music": {"offset": 0.0, "fadeOut": 3.0},
}
json.dump(tl, open(path, "w"), indent=1)
print(f"{tl['duration']} s", {k: v["at"] for k, v in beats.items()}, "card1", card1, "end", end)
