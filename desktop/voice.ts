import { execFile } from 'node:child_process';
import { join, isAbsolute } from 'node:path';
import { ffmpeg } from './media.ts';

import type { LocalSound as SoundCue } from '../shared/desktop.ts';
export type { SoundCue };

// 仅 Windows PowerShell 5.1 的 .NET Framework 提供系统 WinRT 桥。
// 脚本固定不拼接数据，台词和路径由 stdin 输入，按纯文本合成，不执行 SSML。
const speechScript = String.raw`
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$json = [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String([Console]::ReadLine())) | ConvertFrom-Json
$type = [Windows.Media.SpeechSynthesis.SpeechSynthesizer, Windows.Media.SpeechSynthesis, ContentType=WindowsRuntime]
$streamType = [Windows.Media.SpeechSynthesis.SpeechSynthesisStream, Windows.Media.SpeechSynthesis, ContentType=WindowsRuntime]
$voice = $type::AllVoices | Where-Object { $_.Language -eq $json.language } | Select-Object -First 1
if (!$voice) {
  $prefix = $json.language.Substring(0,2) + '-*'
  $voice = $type::AllVoices | Where-Object { $_.Language -like $prefix } | Select-Object -First 1
}
if (!$voice) { exit 42 }
$synth = $type::new()
try {
  $synth.Voice = $voice
  $op = $synth.SynthesizeTextToStreamAsync([string]$json.text)
  $asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -like 'IAsyncOperation?1'
  } | Select-Object -First 1
  $task = $asTask.MakeGenericMethod($streamType).Invoke($null, @($op))
  $stream = $task.GetAwaiter().GetResult()
  $source = [IO.WindowsRuntimeStreamExtensions]::AsStreamForRead($stream)
  $dest = [IO.File]::Open($json.file, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write)
  $source.CopyTo($dest)
} finally {
  if ($dest) { $dest.Dispose() }
  if ($source) { $source.Dispose() }
  if ($stream) { $stream.Dispose() }
  $synth.Dispose()
}`;

async function speech(file: string, text: string, signal: AbortSignal) {
  if (process.platform !== 'win32') throw new Error('本机配音需要 Windows 语音组件。');
  const language = /\p{Script=Han}/u.test(text) ? 'zh-CN' : 'en-US';
  const powershell = join(process.env.SystemRoot || 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const data = Buffer.from(JSON.stringify({ text, file, language }), 'utf8').toString('base64');
  return new Promise<void>((resolve, reject) => {
    const child = execFile(powershell, ['-NoProfile', '-NonInteractive', '-Command', speechScript],
      { windowsHide: true, signal, timeout: 180000 }, err => {
        if (signal.aborted) return reject(signal.reason);
        if (!err) return resolve();
        if (err.code === 42) {
          return reject(new Error('未找到' + (language === 'zh-CN' ? '中文' : '英文') + '离线语音，请在 Windows 设置的「时间和语言 → 语音」中添加。'));
        }
        reject(new Error('Windows 离线语音合成失败，请检查语音组件和输出路径。'));
      });
    child.stdin!.on('error', () => {}); // 启动失败时交给 execFile 回调报告。
    child.stdin!.end(data + '\n');
  });
}

// 预设均来自本机噪声源。只向滤镜插入已校验的秒数，原始描述不进入 FFmpeg。
function sound(cue: SoundCue, d: number) {
  if (cue.kind === 'ambience') {
    if (/雨|\brain\b/i.test(cue.text)) {
      return `anoisesrc=c=pink:a=0.32:d=${d},highpass=f=300,lowpass=f=6600,tremolo=f=0.28:d=0.20[bed];` +
        `anoisesrc=c=velvet:density=0.003:a=0.4:d=${d},bandpass=f=1700:width_type=h:width=1200[drop];` +
        '[bed][drop]amix=inputs=2:normalize=0';
    }
    if (/风|風|\bwind\b/i.test(cue.text)) {
      return `anoisesrc=c=brown:a=0.48:d=${d},highpass=f=70,lowpass=f=620,tremolo=f=0.31:d=0.65,tremolo=f=0.83:d=0.33`;
    }
    throw new Error('本机环境声支持「雨声」或「风声」，其他声音请导入素材。');
  }
  if (cue.kind === 'effect') {
    if (/脚步|腳步|footsteps?/i.test(cue.text)) {
      return `anoisesrc=c=pink:a=0.9:d=${d},lowpass=f=1650,aeval='val(0)*(exp(-19*mod(t,0.54))+0.6*exp(-29*mod(t+0.43,0.54)))'`;
    }
    if (/敲|knock/i.test(cue.text)) {
      return `anoisesrc=c=white:a=0.7:d=${d},bandpass=f=465:width_type=h:width=265,aeval='val(0)*exp(-34*mod(t,0.32))',aecho=0.8:0.75:45:0.25,volume=3.2`;
    }
    throw new Error('本机动作音效支持「脚步」或「敲击」，其他声音请导入素材。');
  }
  throw new Error('不支持这种声音。');
}

export async function synthesize(file: string, cue: SoundCue, signal: AbortSignal): Promise<void> {
  signal.throwIfAborted();
  if (!isAbsolute(file) || /^[/\\]{2}/.test(file) || !/\.wav$/i.test(file)) throw new Error('请使用本机 WAV 输出路径。');
  if (typeof cue.text !== 'string' || !cue.text.trim()) throw new Error('缺少台词或音效描述。');
  if (cue.kind === 'voice') return speech(file, cue.text, signal);
  const d = cue.duration ?? (cue.kind === 'ambience' ? 8 : 1);
  if (!Number.isFinite(d) || d < 0.05 || d > 1800) throw new Error('音效时长应在 0.05 到 1800 秒之间。');
  const fade = Math.min(d / 4, cue.kind === 'ambience' ? 0.25 : 0.012);
  await ffmpeg(['-f', 'lavfi', '-i', sound(cue, d), '-t', String(d),
    '-af', `afade=t=in:d=${fade},afade=t=out:st=${d - fade}:d=${fade}`,
    '-ar', '48000', '-ac', '1', '-c:a', 'pcm_s16le', '-n', file], signal);
}
