"""Build local, anonymized review samples. Do not give the reader key.json or this file."""

import hashlib
import json
from pathlib import Path
import re
import subprocess

from PIL import Image

studio = Path(__file__).resolve().parents[2]
out = studio / 'tmp/round-a/vision'
out.mkdir(parents=True, exist_ok=True)


def sample(code, source, start, step, single, reference, target):
    """Nominal times are in tenths of seconds. Store actual source PTS as well."""
    path = studio.parent / source
    # Remove the bottom subtitle band; do not draw identifying text or timing cues.
    w, h = 640, 300
    # One edit has frame PTS 1.95 ms ahead of nominal. Include that frame on seek.
    source_args = ['-ss', f'{start / 10 - .005:.3f}', '-i', str(path), '-an']
    info = json.loads(subprocess.check_output([
        'ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries',
        'stream=r_frame_rate,time_base', '-of', 'json', str(path),
    ]))['streams'][0]
    stride = int(info['r_frame_rate'].split('/')[0]) * step // 10
    numerator, denominator = map(int, info['time_base'].split('/'))
    clip = out / f'{code}.mp4'
    subprocess.run([
        'ffmpeg', '-v', 'error', '-y', *source_args, '-map_metadata', '-1', '-map_chapters', '-1',
        '-vf', 'setpts=PTS-STARTPTS,fps=30,crop=1920:900:0:0,scale=960:450:flags=area',
        '-frames:v', str(12 * step * 3), '-c:v', 'libx264', '-preset', 'fast', '-crf', '15',
        '-pix_fmt', 'yuv420p', str(clip),
    ], check=True)
    extraction = subprocess.run([
        'ffmpeg', '-hide_banner', '-nostats', '-copyts', *source_args,
        '-frames:v', '12', '-vf', f"select='not(mod(n,{stride}))',showinfo,crop=1920:900:0:0,scale={w}:{h}:flags=area",
        '-fps_mode', 'passthrough', '-pix_fmt', 'rgb24', '-f', 'rawvideo', 'pipe:1',
    ], capture_output=True, check=True)
    data = extraction.stdout
    frame_size = w * h * 3
    assert len(data) == frame_size * 12
    sheet = Image.new('RGB', (w * 3 + 8, h * 4 + 12), '#202228')
    for i in range(12):
        frame = Image.frombytes('RGB', (w, h), data[i * frame_size:(i + 1) * frame_size])
        if i == single:
            frame.save(out / f'{code}-1.png')
        sheet.paste(frame, (i % 3 * (w + 4), i // 3 * (h + 4)))
    sheet.save(out / f'{code}-2.png')
    times = [(start + i * step) / 10 for i in range(12)]
    stamps = [round(int(t) * numerator / denominator, 6)
              for t in re.findall(rb'\bpts:\s*(\d+)', extraction.stderr)[:12]]
    assert len(stamps) == 12 and all(abs(t - pts) < .005 for t, pts in zip(times, stamps))
    return {
        'source': source, 'sha256': hashlib.sha256(path.read_bytes()).hexdigest(),
        'single': times[single], 'samples': times, 'source_pts': stamps, 'clip': clip.name,
        'reference': reference, 'target': target,
    }


def mug(code, version, target):
    return sample(code, f'loveyourself/out/留一盏灯给自己_LoveYourself_v{version}.mp4',
                  595, 5, 5, 'loveyourself/v8/README.md (00:57.6–01:05.6), review/v8/coffee-v7-v8.mp4', target)


cases = {
    'K4': mug('K4', 7, '抿饮时杯沿未可靠接触嘴唇，杯子在脸颊后被遮挡。检查手随杯身移动的关系。'),
    # Match the archived picture, not the directory number. prev_round4 already changed the shot.
    'R8': sample('R8', 'majorcharacter/youth/build/prev_round3/主角_像素MV_1080p.mp4',
                 2337, 3, 6, 'majorcharacter/youth/prompts/03_review_r4.md §用户点名；review_r4/gemini_review.md §一；review_r4/checks/t235.5.png',
                 '创作者不满意人物特写。旧审片提及头盔状后脑、脸耳间透天缝隙、棍状手臂和辨识度低的纸火箭。审美与可见瑕疵分开评。'),
    'S2': mug('S2', 8, '返修对照。杯沿贴唇，杯身位于脸颊前方，手随杯运动。对照不代表整镜无缺陷或已通过。'),
}
(out / 'key.json').write_text(json.dumps(cases, ensure_ascii=False, indent=2), encoding='utf-8')
