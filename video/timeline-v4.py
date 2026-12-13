#!/usr/bin/env python3
"""Writes film/src/timeline-v4.json for film v4 (problems first, one evening, no voice): each beat's source segments
in its take (cuts only skip model and GPU waits and idle time; every rate is 1), its length in music beats, the film
time it starts at, the clock in the corner, and the takes' model-call ledgers. Every cut lands on the music's beat
grid: the track is about 105 BPM (0.57 s a beat) and starts at its first beat (music.offset).

    python3 -I timeline-v4.py"""
import json
import os

here = os.path.dirname(os.path.abspath(__file__))
path = os.path.join(here, "film", "src", "timeline-v4.json")
BEAT = 0.57
APP = [0, 52, 1440, 848]
RACK = [1048, 52, 392, 848]
# name: take, source segments, length in music beats, clock
beats = {
    "orange": {"take": "v2-hook", "segs": [[0.0, 4.56, 1]], "n": 8, "clock": "6:42 PM"},
    "rack": {"take": "v2-hook", "segs": [[5.5, 7.6, 1], [8.3, 10.76, 1]], "n": 8, "clock": "6:43 PM"},
    # the same recorded reply, Program tab and Controls tab: the replay ends 1.1 s later in v3-ctl
    "prog": {"take": "v3-prog", "segs": [[0.3, 4.86, 1]], "n": 8, "clock": "6:43 PM", "crop": RACK},
    "ctl": {"take": "v3-ctl", "segs": [[1.4, 5.96, 1]], "n": 8, "clock": "6:43 PM", "crop": RACK, "with": "prog"},
    "film": {"take": "v2-film", "segs": [[4.4, 10.1, 1]], "n": 10, "clock": "7:31 PM"},
    "tourists": {"take": "v3-remove", "segs": [[1.4, 3.8, 1], [40.5, 43.8, 1]], "n": 10, "clock": "8:12 PM"},
    "paint": {"take": "v3-remove", "segs": [[43.8, 46.9, 1], [59.3, 61.33, 1]], "n": 9, "clock": "8:14 PM"},
    "sky": {"take": "v3-sky", "segs": [[1.9, 4.0, 1], [44.9, 48.5, 1]], "n": 10, "clock": "9:20 PM"},
    "versions": {"take": "v3-sky", "segs": [[48.5, 49.3, 1], [86.6, 90.93, 1]], "n": 9, "clock": "9:22 PM"},
    "control": {"take": "v3-follow", "segs": [[5.9, 8.0, 1], [11.3, 15.47, 1]], "n": 11, "clock": "10:31 PM"},
    "batch": {"take": "v2-film", "segs": [[36.44, 38.6, 1], [44.3, 47.27, 1]], "n": 9, "clock": "11:05 PM"},
}
CARDS = {"keep": (8, "11:58 PM"), "end": (10, None)}
ORDER = ["orange", "rack", "prog", "ctl", "film", "tourists", "paint", "sky", "versions", "control", "batch", "keep", "end"]

dur = lambda b: sum((e - a) / r for a, e, r in beats[b]["segs"])
t, cards = 0.0, {}
for n in ORDER:
    if n in CARDS:
        k, clock = CARDS[n]
        cards[n] = {"span": [round(t, 3), round(t + k * BEAT, 3)], "clock": clock}
        t += k * BEAT
        continue
    b = beats[n]
    b.setdefault("crop", APP)
    b.setdefault("px", 1.4)
    assert abs(dur(n) - b["n"] * BEAT) < 0.02, (n, dur(n), b["n"] * BEAT)
    assert dur(n) <= 7, n
    if "with" in b:
        b["at"] = beats[b["with"]]["at"]
    else:
        b["at"] = round(t, 3)
        t += b["n"] * BEAT


def events(take):
    return json.load(open(os.path.join(here, "takes", take, "events.json")))


takes = sorted({b["take"] for b in beats.values()})
tl = {
    "fps": 30,
    "duration": round(t, 2),
    "beat": BEAT,
    "lufs": -14,
    "takes": {k: {"w": 1440, "h": 900, "calls": [e["t"] for e in events(k) if e["type"] == "call"]} for k in takes},
    "cards": cards,
    "beats": beats,
    "vo": {},
    "music": {"offset": 0.22, "fadeOut": 2.5},
}
json.dump(tl, open(path, "w"), indent=1)
print(f"{tl['duration']} s", {k: (v["at"], round(dur(k), 2)) for k, v in beats.items()}, {k: v["span"] for k, v in cards.items()})
