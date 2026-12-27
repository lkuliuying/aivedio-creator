"""Local A1 calibration. Keep the script and key.json away from blind listeners.

Run with Python, numpy, Pillow and ffmpeg on PATH. Pass --seed from a previous
key to reproduce its order. The inputs are generated from scratch. No project
media, internet service or system audio device is used.
"""
import argparse
import hashlib
import json
from pathlib import Path
import random
import secrets
import subprocess
import wave

import numpy as np
from PIL import Image, ImageDraw


OUT = Path(__file__).resolve().parents[2] / 'tmp/round-a/hearing'
RATE, FPS = 16000, 25
W, H = 240, 144
AV_SEC, PHRASE_SEC = 2, 4


def ffmpeg(*args, data=None):
    return subprocess.run(['ffmpeg', '-v', 'error', '-nostdin', '-y', *args],
                          input=data, check=True, stdout=subprocess.PIPE).stdout


def wav(path, samples):
    with wave.open(str(path), 'wb') as file:
        file.setparams((1, 2, RATE, 0, 'NONE', 'not compressed'))
        file.writeframes(samples.astype('<i2').tobytes())


def lamp(on):
    frame = Image.new('RGB', (W, H), '#101925')
    pen = ImageDraw.Draw(frame)
    pen.ellipse((75, 27, 165, 117), outline='#48546a', width=2)
    pen.ellipse((82, 34, 158, 110), fill='#ffcf54' if on else '#25344e')
    return frame.tobytes()


def cue(onset):
    signal = np.zeros(RATE * AV_SEC)
    if onset is not None:
        t = np.arange(int(RATE * .16)) / RATE
        i = round(onset * RATE)
        signal[i:i + len(t)] = .58 * np.sin(2 * np.pi * 790 * t) * np.exp(-24 * t)
    return signal


def note(hz, length, voice):
    t = np.arange(round(length * RATE)) / RATE
    x = 2 * np.pi * hz * t
    if voice == 'bell':
        y = (np.sin(x) + .35 * np.sin(2.71*x) + .2 * np.sin(4.08*x)) * np.exp(-6*t)
    elif voice == 'reed':
        y = (np.sin(x) + .28 * np.sin(3*x) + .17 * np.sin(5*x)) * (1 - np.exp(-40*t))
    else:
        y = (np.sin(x) + .16 * np.sin(2*x)) * (1 - np.exp(-18*t)) * np.exp(-2*t)
    return y * np.clip((length-t)*25, 0, 1)


def phrase(group, bpm, voice, pitches, intention=None):
    # Synthetic interval probes only. Timbre pair holds pitch and rhythm
    # constant. Valence pair has deliberately different orchestration.
    result = np.zeros(RATE * PHRASE_SEC)
    events = []
    for n, chord in enumerate(pitches):
        start = .18 + n * 60 / bpm
        i = round(start * RATE)
        for hz in chord:
            sound = note(hz, min(52 / bpm, PHRASE_SEC - start), voice)
            result[i:i+len(sound)] += sound
        events.append(round(start, 4))
    return result * (.54 / np.max(np.abs(result))), dict(
        group=group, bpm=bpm, voice=voice, pitches_hz=pitches, onset_sec=events,
        intention_only=intention)


def make_phrases():
    intervals = [[313], [421], [376], [502], [352], [470]]
    return [
        phrase('rate', 70, 'bell', [[346]] * 5),
        phrase('rate', 140, 'bell', [[346]] * 9),
        phrase('timbre', 90, 'bell', intervals),
        phrase('timbre', 90, 'reed', intervals),
        phrase('expression', 63, 'soft',
               [[168, 201, 252], [158, 188, 237], [143, 170, 214], [129, 154, 194]],
               'subdued, weight settling down'),
        phrase('expression', 128, 'bell',
               [[252, 315, 378], [472], [278, 348, 417], [553], [327, 409, 491],
                [618], [349, 436, 524], [699]], 'bright, gaining momentum'),
    ]


def main(seed):
    OUT.mkdir(exist_ok=True, parents=True)
    rng = random.Random(seed)
    trials = [(1., a) for a in (None, .60, .92, 1., 1.08, 1.40)] + [(.60, 1.), (1.40, 1.)]
    rng.shuffle(trials)
    off, on = lamp(False), lamp(True)
    frames, samples = [], []
    for light, beep in trials:
        start = round(light * FPS)
        frames.extend(on if start <= i < start+6 else off for i in range(FPS * AV_SEC))
        samples.append(cue(beep))

    # All light timings are integer frame indices. Lossless image coding makes
    # the decoded equal-image controls pixel identical across GOPs.
    pcm = np.rint(np.concatenate(samples) * 32767).astype('<i2')
    joined, video = OUT / 'set.wav', OUT / 'set.mp4'
    wav(joined, pcm)
    ffmpeg('-f', 'rawvideo', '-pix_fmt', 'rgb24', '-s', f'{W}x{H}',
           '-r', str(FPS), '-i', '-', '-i', str(joined),
           '-c:v', 'libx264', '-qp', '0', '-pix_fmt', 'yuv420p', '-g', str(AV_SEC * FPS),
           '-c:a', 'aac', '-b:a', '80k', '-movflags', '+faststart', str(video),
           data=b''.join(frames))
    decoded = np.frombuffer(ffmpeg('-i', str(video), '-vn', '-f', 's16le', '-'), '<i2')
    pixels = np.frombuffer(ffmpeg('-i', str(video), '-an', '-pix_fmt', 'gray',
                                  '-f', 'rawvideo', '-'), 'u1').reshape(-1, H, W)
    assert len(pixels) == FPS * AV_SEC * len(trials) and len(decoded) >= len(pcm)
    rows = []
    for n, (light, beep) in enumerate(trials):
        part = decoded[n * AV_SEC * RATE:(n + 1) * AV_SEC * RATE]
        scene = pixels[n * AV_SEC * FPS:(n + 1) * AV_SEC * FPS]
        name = f'{n + 1:02}.wav'
        wav(OUT / name, part)
        v = int(np.flatnonzero(scene[:, H//2, W//2] > 120)[0]) / FPS
        above = np.flatnonzero(np.abs(part.astype(float)) > .10 * 32768)
        a = int(above[0]) / RATE if len(above) else None
        assert v == light and ((a is None and beep is None)
                               or (a is not None and beep is not None and abs(a-beep) < .005))
        rows.append(dict(file=name, light_sec=light, beep_sec=beep,
                         decoded_light_sec=v, decoded_beep_sec=a,
                         audio_minus_light_ms=None if a is None else round(1000 * (a-v), 3),
                         gray_sha256=hashlib.sha256(scene.tobytes()).hexdigest()))

    music = make_phrases()
    rng.shuffle(music)
    probes = []
    for n, (y, info) in enumerate(music, start=1):
        name = f'p{n:02}.wav'
        wav(OUT / name, np.rint(y * 32767))
        probes.append(dict(file=name, **info))
    key = dict(seed=seed, fps=FPS, rate=RATE, av_seconds=AV_SEC,
               mp4_sha256=hashlib.sha256(video.read_bytes()).hexdigest(),
               detection='center gray >120, first absolute PCM amplitude >10% full scale',
               trials=rows, phrase_seconds=PHRASE_SEC, probes=probes)
    (OUT / 'key.json').write_text(json.dumps(key, indent=2), encoding='utf-8')
    print(f'AV: {len(rows)} x {AV_SEC} s, audio: {len(probes)} x {PHRASE_SEC} s, output: {OUT}')


if __name__ == '__main__':
    args = argparse.ArgumentParser()
    args.add_argument('--seed', type=int, default=secrets.randbits(48))
    main(args.parse_args().seed)
