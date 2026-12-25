import { execFile } from 'node:child_process';
import { mkdtemp, writeFile, readFile, rm, rmdir, stat } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import sharp from 'sharp';
import { leftovers } from '../domain/clean.js';
import { MediaError } from '../domain/errors.js';
import {
  maxTestVideo,
  checkContainer,
  cleanVideo,
  inspectMovie,
  measurements,
  VideoRefusal,
  type Facts,
  type Playback,
} from '../domain/video-probe.js';

const exec = promisify(execFile);

const movieInput = [
  '-protocol_whitelist',
  'file',
  '-f',
  'mov',
  '-enable_drefs',
  '0',
  '-use_absolute_path',
  '0',
  '-threads',
  '1',
];
const noTags = [
  '-map_metadata',
  '-1',
  '-map_metadata:s',
  '-1',
  '-map_chapters',
  '-1',
  '-metadata:s:v:0',
  'encoder=',
  '-metadata:s:v:0',
  'handler_name=VideoHandler',
  '-metadata:s:a:0',
  'handler_name=SoundHandler',
];
const h264 = [
  '-c:v',
  'libx264',
  '-threads:v',
  '1',
  '-preset',
  'veryfast',
  '-pix_fmt',
  'yuv420p',
  '-flags:v',
  '+bitexact',
  '-bsf:v',
  'filter_units=remove_types=6',
  '-fflags',
  '+bitexact',
  '-movflags',
  '+faststart',
  '-fs',
  String(maxTestVideo),
  '-t',
  '121',
];
const ffmpeg = [
  '-nostdin',
  '-hide_banner',
  '-loglevel',
  'error',
  '-xerror',
  '-filter_threads',
  '1',
  '-filter_complex_threads',
  '1',
];
const source = 'source.mov';
const output = 'clean.mp4';
type MovieName = typeof output | '720p.mp4' | '480p.mp4';
const encoded = (name: MovieName) => 'encoded-' + name;
const movies: MovieName[] = [output, '720p.mp4', '480p.mp4'];
const files = [source, ...movies, ...movies.map(encoded), 'frame.png'];

async function cleanup(dir: string) {
  // Never accept file names from an upload. Only remove this worker's own fixed files.
  try {
    for (const name of files) await rm(join(dir, name), { force: true });
    await rmdir(dir);
  } catch {
    throw new MediaError('MEDIA.VIDEO_CLEANUP');
  }
}

async function workspace<T>(task: (directory: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'kalakar-clip-'));
  let result: T;
  try {
    result = await task(dir);
  } catch (error) {
    try {
      await cleanup(dir);
    } catch (failure) {
      throw new AggregateError([error, failure], 'MEDIA.VIDEO_CLEANUP', { cause: failure });
    }
    throw error;
  }
  await cleanup(dir);
  return result;
}
async function run(cwd: string, program: 'ffmpeg' | 'ffprobe', args: string[], input = false) {
  // In particular do not pass storage keys, database URIs, FFREPORT or the host environment.
  const env: NodeJS.ProcessEnv = {};
  for (const key of ['PATH', 'SystemRoot', 'WINDIR', 'FONTCONFIG_PATH', 'HOME']) {
    if (process.env[key]) env[key] = process.env[key];
  }
  try {
    const { stdout } = await exec(program, ['-max_alloc', '134217728', ...args], {
      cwd,
      windowsHide: true,
      timeout: 90000,
      killSignal: 'SIGKILL',
      maxBuffer: 256 * 1024,
      encoding: 'utf8',
      env,
    });
    return stdout;
  } catch (error) {
    if (
      input &&
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      typeof error.code === 'number'
    )
      throw new VideoRefusal('MEDIA.CORRUPT_FILE');
    throw new MediaError('MEDIA.VIDEO_WORKER');
  }
}
async function probe(dir: string, name: string, clean: boolean) {
  const report = await run(
    dir,
    'ffprobe',
    [
      '-v',
      'error',
      ...movieInput,
      '-show_format',
      '-show_streams',
      '-show_chapters',
      '-of',
      'json',
      name,
    ],
    !clean,
  );
  return measurements(report, clean);
}

async function verifySize(dir: string, name: string) {
  const path = join(dir, name);
  const { size } = await stat(path);
  if (size <= 0 || size >= maxTestVideo) throw new VideoRefusal('MEDIA.SIZE_EXCEEDED');
}

async function bounded(dir: string, name: string) {
  await verifySize(dir, name);
  return readFile(join(dir, name));
}

function codec(facts: Facts): Playback {
  return {
    video_codec: 'h264',
    audio_codec: facts.audio ? 'aac' : 'none',
    duration_ms: facts.duration_ms,
    clean: cleanVideo,
  };
}
// FFmpeg 6.1 writes a compressor name after clearing stream metadata during
// encoding. Copy the encoded packets into a fresh container without invoking
// the encoder again. Keep every track so verification can refuse extras.
export async function finishEncodedMovie(dir: string, name: MovieName) {
  const intermediate = encoded(name);
  await verifySize(dir, intermediate);
  await run(dir, 'ffmpeg', [
    ...ffmpeg,
    ...movieInput,
    '-i',
    intermediate,
    '-map',
    '0',
    ...noTags,
    '-c',
    'copy',
    '-fflags',
    '+bitexact',
    '-movflags',
    '+faststart',
    '-fs',
    String(maxTestVideo),
    name,
  ]);
  const bytes = await bounded(dir, name);
  inspectMovie(bytes);
  const facts = await probe(dir, name, true);
  return { bytes, width_px: facts.width_px, height_px: facts.height_px, playback: codec(facts) };
}

export async function sanitiseClip(raw: Buffer, contentType: string) {
  if (raw.length > maxTestVideo) throw new VideoRefusal('MEDIA.SIZE_EXCEEDED');
  checkContainer(raw, contentType);
  return workspace(async (dir) => {
    await writeFile(join(dir, source), raw, { flag: 'wx', mode: 0o600 });
    const original = await probe(dir, source, false);
    await run(
      dir,
      'ffmpeg',
      [
        ...ffmpeg,
        ...movieInput,
        '-i',
        source,
        '-map',
        '0:V:0',
        '-map',
        '0:a:0?',
        '-sn',
        '-dn',
        ...noTags,
        '-vf',
        'crop=trunc(iw/2)*2:trunc(ih/2)*2,setsar=1',
        ...h264,
        '-c:a',
        'aac',
        '-threads:a',
        '1',
        '-flags:a',
        '+bitexact',
        encoded(output),
      ],
      true,
    );
    const clean = await finishEncodedMovie(dir, output);
    if (
      (clean.playback.audio_codec === 'aac') !== original.audio ||
      clean.playback.duration_ms !== original.duration_ms
    )
      throw new VideoRefusal('MEDIA.CORRUPT_FILE');
    return {
      ...clean,
      container_had_location: original.container_had_location,
      stream_had_location: original.stream_had_location,
    };
  });
}

export async function variantsForClip(master: Buffer, watermark: boolean) {
  return workspace(async (dir) => {
    await writeFile(join(dir, output), master, { flag: 'wx', mode: 0o600 });
    const original = await probe(dir, output, true);
    if (Math.min(original.width_px, original.height_px) < 720)
      throw new MediaError('MEDIA.VIDEO_UPSCALE');
    const rendition = async (edge: 720 | 480) => {
      const file = edge === 720 ? '720p.mp4' : '480p.mp4';
      const scale =
        original.width_px >= original.height_px
          ? `scale=-2:${String(edge)}`
          : `scale=${String(edge)}:-2`;
      const label = watermark
        ? ",drawtext=text='Work in progress':fontsize=16:fontcolor=white:box=1:boxcolor=black@0.7:boxborderw=5:x=w-tw-16:y=h-th-16"
        : '';
      await run(dir, 'ffmpeg', [
        ...ffmpeg,
        ...movieInput,
        '-i',
        output,
        '-map',
        '0:V:0',
        '-map',
        '0:a:0?',
        ...noTags,
        '-vf',
        scale + ',setsar=1' + label,
        ...h264,
        '-c:a',
        'copy',
        encoded(file),
      ]);
      const clip = await finishEncodedMovie(dir, file);
      if (
        Math.min(clip.width_px, clip.height_px) !== edge ||
        clip.playback.duration_ms !== original.duration_ms ||
        clip.playback.audio_codec !== codec(original).audio_codec
      )
        throw new MediaError('MEDIA.VIDEO_OUTPUT');
      return clip;
    };
    const hd = await rendition(720);
    const sd = await rendition(480);
    // Read the poster from the verified HD output, including its exact WIP label.
    await run(dir, 'ffmpeg', [
      ...ffmpeg,
      ...movieInput,
      '-i',
      '720p.mp4',
      '-map',
      '0:V:0',
      '-frames:v',
      '1',
      '-threads:v',
      '1',
      'frame.png',
    ]);
    const poster = await sharp(await bounded(dir, 'frame.png'))
      .jpeg({ quality: 80 })
      .toBuffer({ resolveWithObject: true });
    if (
      leftovers(poster.data, 'image/jpeg').length ||
      poster.info.width !== hd.width_px ||
      poster.info.height !== hd.height_px
    )
      throw new MediaError('MEDIA.VIDEO_POSTER');
    return {
      hd,
      sd,
      poster: { bytes: poster.data, width_px: poster.info.width, height_px: poster.info.height },
    };
  });
}
