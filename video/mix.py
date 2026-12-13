#!/usr/bin/env python3
"""Puts the voice-over and the music under the rendered (silent) Darkroom film.

    python3 -I video/mix.py PICTURE.mp4 MUSIC OUT.mp4 WORKDIR

- every line in video/vo/*.wav: leading silence cut, long pauses shortened, 6% faster, then
  levelled to -22 LUFS, placed at its cue in timeline.json;
- the music: faded in and out, levelled to a -28 LUFS bed, ducked about 10 dB under the voice
  (sidechaincompress keyed by the voice bus);
- the sum normalised to -16 LUFS integrated (two-pass loudnorm, true peak -1.5 dB), AAC 192k,
  muxed with the untouched picture.
Prints the measured loudness of the voice lines, the bed, the ducking and the final mix. Nothing
is played on the speakers.
"""
import json
import os
import re
import subprocess
import sys

picture, music, out, work = sys.argv[1:5]
here = os.path.dirname(os.path.abspath(__file__))
F = os.environ.get("FILM", "")  # v2, v3: timeline-<F>.json and the vo/<F>-*.wav lines
TL = json.load(open(os.path.join(here, "film", "src", f"timeline-{F}.json" if F else "timeline.json")))
os.makedirs(work, exist_ok=True)
DUR = TL["duration"]
NICE = ["systemd-run", "--user", "--scope", "-q", "-p", "CPUQuota=300%", "-p", "MemoryMax=3G", "nice", "-n", "19", "ionice", "-c3"]
LUFS = TL.get("lufs", -16)  # v4: -14, music only


def ff(*args):
    subprocess.run(NICE + ["ffmpeg", "-nostdin", "-hide_banner", "-loglevel", "error", "-threads", "3", "-y", *args], check=True)


def lufs(path, extra=None):
    cmd = ["ffmpeg", "-nostdin", "-nostats", *(extra or []), "-i", path, "-af", "ebur128=peak=true", "-f", "null", "-"]
    err = subprocess.run(cmd, capture_output=True, text=True).stderr
    summary = err[err.rfind("Summary:"):]
    i = float(re.search(r"I:\s+(-?[0-9.]+) LUFS", summary).group(1))
    peak = re.search(r"Peak:\s+(-?[0-9.inf]+) dBFS", summary)
    return i, (peak.group(1) if peak else "?")


def finish(summed):
    """normalise to the film's loudness (two-pass loudnorm, true peak -1.5 dB) and put it under the picture"""
    err = subprocess.run(NICE + ["ffmpeg", "-nostdin", "-hide_banner", "-i", summed, "-af",
                                 f"loudnorm=I={LUFS}:TP=-1.5:LRA=11:print_format=json", "-f", "null", "-"],
                         capture_output=True, text=True).stderr
    m = json.loads(err[err.rfind("{"):err.rfind("}") + 1])
    final_audio = os.path.join(work, "final.wav")
    ff("-i", summed, "-af",
       f"loudnorm=I={LUFS}:TP=-1.5:LRA=11:measured_I={m['input_i']}:measured_TP={m['input_tp']}:measured_LRA={m['input_lra']}"
       f":measured_thresh={m['input_thresh']}:offset={m['target_offset']}:linear=true", "-ar", "48000", final_audio)
    ff("-i", picture, "-i", final_audio, "-map", "0:v", "-map", "1:a", "-map_metadata", "-1", "-map_chapters", "-1", "-c:v", "copy", "-c:a", "aac", "-b:a", "192k",
       "-shortest", "-movflags", "+faststart", out)
    i, peak = lufs(out)
    print(f"final: {i:.1f} LUFS integrated, peak {peak} dBFS -> {out}")


OFF = TL["music"].get("offset", 0.0)
if not TL["vo"]:
    # no voice (v4): the music is the soundtrack, cut so its beats land on the film's cuts
    fo = TL["music"]["fadeOut"]
    bed = os.path.join(work, "bed.wav")
    ff("-i", music, "-af", f"atrim={OFF}:{OFF + DUR},asetpts=N/SR/TB,afade=t=in:d=0.4,afade=t=out:st={DUR - fo}:d={fo}", "-ar", "48000", "-ac", "2", bed)
    finish(bed)
    sys.exit(0)

# 1. Voice lines.
lines = []
for key, at in TL["vo"].items():
    src = os.path.join(here, "vo", f"{F + '-' if F else ''}{key}.wav")
    tmp = os.path.join(work, f"vo-{key}-a.wav")
    ff("-i", src, "-af", "silenceremove=start_periods=1:start_threshold=-45dB:stop_periods=-1:stop_duration=0.4"
       ":stop_threshold=-40dB:stop_silence=0.35,atempo=1.06", "-ar", "48000", "-ac", "1", tmp)
    i, _ = lufs(tmp)
    lev = os.path.join(work, f"vo-{key}.wav")
    ff("-i", tmp, "-af", f"volume={-22 - i:.2f}dB", "-ar", "48000", "-ac", "1", lev)
    d = float(subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "csv=p=0", lev],
                             capture_output=True, text=True, check=True).stdout)
    lines.append((key, at, lev, d))
    print(f"vo {key}: at {at:.2f} s, {d:.2f} s long, ends {at + d:.2f} s, {i:.1f} -> {lufs(lev)[0]:.1f} LUFS")

inputs, chains = [], []
for n, (key, at, lev, d) in enumerate(lines):
    inputs += ["-i", lev]
    ms = int(round(at * 1000))
    chains.append(f"[{n}:a]adelay={ms}|{ms},apad=whole_dur={DUR}[v{n}]")
vo_bus = os.path.join(work, "vo-bus.wav")
ff(*inputs, "-filter_complex", ";".join(chains) + ";" + "".join(f"[v{n}]" for n in range(len(lines)))
   + f"amix=inputs={len(lines)}:normalize=0:duration=longest,atrim=0:{DUR}[o]", "-map", "[o]", "-ar", "48000", "-ac", "2", vo_bus)

# 2. Music bed at -28 LUFS.
fade_out = TL["music"]["fadeOut"]
bed0 = os.path.join(work, "bed0.wav")
ff("-i", music, "-af", f"atrim=0:{DUR},asetpts=N/SR/TB,afade=t=in:d=1.2,afade=t=out:st={DUR - fade_out}:d={fade_out}",
   "-ar", "48000", "-ac", "2", bed0)
i, _ = lufs(bed0)
bed = os.path.join(work, "bed.wav")
ff("-i", bed0, "-af", f"volume={-28 - i:.2f}dB", bed)
print(f"music bed: {i:.1f} -> {lufs(bed)[0]:.1f} LUFS")

# 3. Duck the bed under the voice, sum, normalise to -16 LUFS.
ducked = os.path.join(work, "bed-ducked.wav")
ff("-i", bed, "-i", vo_bus, "-filter_complex",
   "[1:a]asplit=1[sc];[0:a][sc]" + os.environ.get("DUCK", "sidechaincompress=threshold=0.016:ratio=3:attack=20:release=700:knee=3") + "[d]",
   "-map", "[d]", ducked)
during = [(at + 0.3, at + d - 0.3) for _, at, _, d in lines if d > 1.2]
red = []
for a, b in during:
    i0, _ = lufs(bed, ["-ss", f"{a:.2f}", "-to", f"{b:.2f}"])
    i1, _ = lufs(ducked, ["-ss", f"{a:.2f}", "-to", f"{b:.2f}"])
    red.append(i0 - i1)
print("ducking under the voice: " + ", ".join(f"{r:.1f}" for r in red) + " dB")
summed = os.path.join(work, "sum.wav")
ff("-i", ducked, "-i", vo_bus, "-filter_complex", "[0:a][1:a]amix=inputs=2:normalize=0:duration=first[o]", "-map", "[o]", summed)
finish(summed)
