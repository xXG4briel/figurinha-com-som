// Exportação local com WebCodecs (Mediabunny) + OffscreenCanvas. Roda no worker.
//
// Saídas:
// - MP4 512×512 (H.264 + AAC) a partir de vídeo, imagem ou GIF, com o som escolhido.
// - PNG ou GIF sem som, na proporção da imagem ou 1:1.
// - Áudio do trecho: M4A (AAC) ou, sem AAC, Ogg Opus.

import {
  ALL_FORMATS,
  AudioSample,
  AudioSampleSink,
  AudioSampleSource,
  BlobSource,
  BufferTarget,
  CanvasSink,
  CanvasSource,
  Input,
  Mp4OutputFormat,
  OggOutputFormat,
  Output,
  canEncodeAudio,
  canEncodeVideo,
  type AudioCodec,
} from "mediabunny";
import { MediaError } from "@/lib/errors";
import { GIF, OUTPUT, SILENT_LOOP } from "@/lib/limits";
import { frameSeconds, loopSeconds, openAnimated } from "@/lib/media/animated";
import type { NormalizedRect } from "@/lib/media/crop";
import type { ExportJob, ExportResult } from "@/lib/media/protocol";

type Visual = NonNullable<ExportJob["visual"]>;
type Progress = (fraction: number) => void;

/** Áudio do trecho já recortado, em PCM planar, começando em t = 0. */
type Pcm = { sampleRate: number; planes: Float32Array[] };

const FADE_S = 0.01; // evita estalo no corte

export async function exportClip(job: ExportJob, onProgress: Progress): Promise<ExportResult> {
  try {
    return await exportFiles(job, onProgress);
  } finally {
    job.caption?.bitmap.close();
  }
}

async function exportFiles(job: ExportJob, onProgress: Progress): Promise<ExportResult> {
  const { visual } = job;
  const startS = job.startMs / 1000;
  const durS =
    job.loopImage && visual
      ? await loopSeconds(visual.file, visual.mime, SILENT_LOOP.minMs / 1000, SILENT_LOOP.maxMs / 1000)
      : (job.endMs - job.startMs) / 1000;

  // Com GIF, a primeira metade da barra é o arquivo principal.
  const share = job.gif ? 0.5 : 1;
  const mainProgress: Progress = (f) => onProgress(f * share);

  const pcm = job.audio ? await readPcm(job.audio.file, startS, durS) : null;
  const audioCodec = pcm ? await pickAudioCodec(pcm.planes.length) : null;

  const image = visual && job.format === "png" ? await renderStill(job, visual) : null;
  const video =
    visual && job.format === "mp4"
      ? await renderVideo(job, durS, pcm, audioCodec, (f) => mainProgress(f * (job.wantAudio ? 0.9 : 1)))
      : null;
  const gif =
    visual && job.gif
      ? await renderGif({ ...job, ...job.gif }, visual, durS, (f) => onProgress(share + f * (1 - share)))
      : null;

  const audio = job.wantAudio && pcm && audioCodec ? await encodeAudioOnly(pcm, audioCodec) : null;
  onProgress(1);
  return { video, audio, image, gif };
}

// ---------------------------------------------------------------- áudio

async function readPcm(file: File, startS: number, durS: number): Promise<Pcm | null> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  try {
    const track = await input.getPrimaryAudioTrack();
    if (!track) return null;
    const sampleRate = track.sampleRate;
    const channels = Math.min(2, track.numberOfChannels);
    const total = Math.round(durS * sampleRate);
    const planes = Array.from({ length: channels }, () => new Float32Array(total));
    let scratch = new Float32Array(0);

    for await (const s of new AudioSampleSink(track).samples(startS, startS + durS)) {
      const n = s.numberOfFrames;
      if (scratch.length < n) scratch = new Float32Array(n);
      // Posição deste bloco dentro do trecho (pode começar antes de startS).
      const offset = Math.round((s.timestamp - startS) * s.sampleRate);
      for (let ch = 0; ch < channels; ch++) {
        // Origem com mais de 2 canais: usa os 2 primeiros. Mono continua mono.
        s.copyTo(scratch, { planeIndex: Math.min(ch, s.numberOfChannels - 1), format: "f32-planar" });
        const plane = planes[ch];
        for (let i = 0; i < n; i++) {
          const j = offset + i;
          if (j >= 0 && j < total) plane[j] = scratch[i];
        }
      }
      s.close();
    }

    const fade = Math.min(Math.round(FADE_S * sampleRate), Math.floor(total / 2));
    for (const plane of planes) {
      for (let i = 0; i < fade; i++) {
        const g = i / fade;
        plane[i] *= g;
        plane[total - 1 - i] *= g;
      }
    }
    return { sampleRate, planes };
  } catch (err) {
    throw new MediaError("decode-failed", String(err));
  } finally {
    input.dispose();
  }
}

let aacRegistered = false;

async function pickAudioCodec(numberOfChannels: number): Promise<AudioCodec> {
  const opts = { numberOfChannels, sampleRate: OUTPUT.audioSampleRate, bitrate: OUTPUT.audioBitrate };
  if (await canEncodeAudio("aac", opts)) return "aac";
  // Sem AAC nativo (ex.: Chrome no Linux): encoder AAC em wasm, carregado só agora.
  if (!aacRegistered) {
    try {
      const { registerAacEncoder } = await import("@mediabunny/aac-encoder");
      registerAacEncoder();
      aacRegistered = true;
    } catch {
      // segue para Opus
    }
  }
  if (aacRegistered && (await canEncodeAudio("aac", opts))) return "aac";
  if (await canEncodeAudio("opus", opts)) return "opus";
  throw new MediaError("encode-unsupported", "audio");
}

function audioSource(codec: AudioCodec, channels: number) {
  return new AudioSampleSource({
    codec,
    bitrate: OUTPUT.audioBitrate,
    transform: { sampleRate: OUTPUT.audioSampleRate, numberOfChannels: channels },
  });
}

/** Fatia o PCM em blocos de 1/10 s, em ordem. */
function* pcmChunks(pcm: Pcm) {
  const step = Math.round(pcm.sampleRate / 10);
  const total = pcm.planes[0].length;
  for (let from = 0; from < total; from += step) {
    const n = Math.min(step, total - from);
    const data = new Float32Array(n * pcm.planes.length);
    pcm.planes.forEach((p, ch) => data.set(p.subarray(from, from + n), ch * n));
    yield new AudioSample({
      data,
      format: "f32-planar",
      numberOfChannels: pcm.planes.length,
      sampleRate: pcm.sampleRate,
      timestamp: from / pcm.sampleRate,
    });
  }
}

async function encodeAudioOnly(pcm: Pcm, codec: AudioCodec) {
  const isAac = codec === "aac";
  const output = new Output({
    format: isAac ? new Mp4OutputFormat({ fastStart: "in-memory" }) : new OggOutputFormat(),
    target: new BufferTarget(),
  });
  const source = audioSource(codec, pcm.planes.length);
  output.addAudioTrack(source);
  try {
    await output.start();
    for (const s of pcmChunks(pcm)) {
      await source.add(s);
      s.close();
    }
    source.close();
    await output.finalize();
  } catch (err) {
    await output.cancel().catch(() => {});
    throw new MediaError("encode-failed", String(err));
  }
  const buffer = output.target.buffer;
  if (!buffer) throw new MediaError("encode-failed", "empty audio");
  return isAac
    ? { blob: new Blob([buffer], { type: "audio/mp4" }), ext: "m4a" }
    : { blob: new Blob([buffer], { type: "audio/ogg" }), ext: "ogg" };
}

// ---------------------------------------------------------------- vídeo

/** Desenha o quadro de origem já recortado no canvas de saída. */
type FrameProvider = {
  /** Desenha o quadro do instante `t` (segundos de saída). Devolve se algo mudou. */
  draw(t: number, ctx: OffscreenCanvasRenderingContext2D): Promise<boolean>;
  close(): void;
};

/** Fonte dos `count` quadros de saída, a `fps` por segundo. */
function openFrames(job: ExportJob, visual: Visual, count: number, fps: number): Promise<FrameProvider> {
  if (visual.kind === "image") return imageFrames(visual.file, visual.mime, visual.crop, job.background);
  const startS = job.startMs / 1000;
  return videoFrames(
    visual.file,
    visual.crop,
    ({ first, duration }) =>
      Array.from({ length: count }, (_, i) =>
        job.videoFollowsTrim ? startS + i / fps : first + ((i / fps) % duration),
      ),
    job.background,
    job.size.width,
  );
}

async function renderVideo(
  job: ExportJob,
  durS: number,
  pcm: Pcm | null,
  audioCodec: AudioCodec | null,
  onProgress: Progress,
) {
  const { width, height } = job.size;
  // Mesma qualidade por pixel quando o quadro não é 512×512.
  const bitrate = Math.round((OUTPUT.videoBitrate * width * height) / OUTPUT.sizePx ** 2);
  const videoOpts = { width, height, bitrate, frameRate: OUTPUT.fps };
  if (!(await canEncodeVideo("avc", videoOpts))) throw new MediaError("encode-unsupported", "avc");

  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) throw new MediaError("encode-unsupported", "canvas");
  ctx.imageSmoothingQuality = "high";

  const visual = job.visual!;
  const frameCount = Math.max(1, Math.round(durS * OUTPUT.fps));
  const frameDur = 1 / OUTPUT.fps;
  const provider = await openFrames(job, visual, frameCount, OUTPUT.fps);

  const output = new Output({ format: new Mp4OutputFormat({ fastStart: "in-memory" }), target: new BufferTarget() });
  const videoSource = new CanvasSource(canvas, { codec: "avc", bitrate });
  output.addVideoTrack(videoSource, { frameRate: OUTPUT.fps });
  const aSource = pcm && audioCodec ? audioSource(audioCodec, pcm.planes.length) : null;
  if (aSource) output.addAudioTrack(aSource);

  try {
    await output.start();
    const chunks = pcm && aSource ? pcmChunks(pcm) : null;
    let nextChunk = chunks?.next();

    for (let i = 0; i < frameCount; i++) {
      const t = i * frameDur;
      // Intercala o áudio com o vídeo para o muxer não acumular uma faixa só.
      while (aSource && nextChunk && !nextChunk.done && nextChunk.value.timestamp <= t + frameDur) {
        await aSource.add(nextChunk.value);
        nextChunk.value.close();
        nextChunk = chunks!.next();
      }
      await provider.draw(t, ctx);
      // Opaca: redesenhar sobre um quadro que não mudou não altera o resultado.
      drawCaption(ctx, job.caption);
      await videoSource.add(t, frameDur);
      onProgress((i + 1) / frameCount);
    }
    while (aSource && nextChunk && !nextChunk.done) {
      await aSource.add(nextChunk.value);
      nextChunk.value.close();
      nextChunk = chunks!.next();
    }
    videoSource.close();
    aSource?.close();
    await output.finalize();
  } catch (err) {
    await output.cancel().catch(() => {});
    if (err instanceof MediaError) throw err;
    throw new MediaError("encode-failed", String(err));
  } finally {
    provider.close();
  }

  const buffer = output.target.buffer;
  if (!buffer) throw new MediaError("encode-failed", "empty video");
  return { blob: new Blob([buffer], { type: "video/mp4" }), ext: "mp4" };
}

/** GIF em loop. Imagens mantêm o tempo original de cada quadro; vídeo usa taxa reduzida. */
async function renderGif(job: ExportJob, visual: Visual, durS: number, onProgress: Progress) {
  const { GIFEncoder, applyPalette, quantize } = await import("gifenc");
  const { width, height } = job.size;
  const canvas = new OffscreenCanvas(width, height);
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) throw new MediaError("encode-unsupported", "canvas");
  ctx.imageSmoothingQuality = "high";

  // O GIF conta o tempo em centésimos: em imagens, avança de 10 em 10 ms e só grava o que mudou.
  const rate = visual.kind === "video" ? GIF.videoFps : 100;
  const tickMs = 1000 / rate;
  const ticks = Math.max(1, Math.round(durS * rate));
  const provider = await openFrames(job, visual, ticks, rate);
  const transparent = job.background === "transparent";
  const format = transparent ? "rgba4444" : "rgb565";
  const gif = GIFEncoder();

  const write = (rgba: Uint8ClampedArray, delay: number) => {
    const palette = quantize(rgba, 256, { format, oneBitAlpha: transparent });
    const transparentIndex = transparent ? palette.findIndex((c) => c[3] === 0) : -1;
    gif.writeFrame(applyPalette(rgba, palette, format), width, height, {
      palette,
      delay,
      transparent: transparentIndex >= 0,
      transparentIndex: Math.max(0, transparentIndex),
      // Com transparência, limpa o quadro anterior antes do próximo.
      dispose: transparent ? 2 : -1,
    });
  };

  try {
    let pending: Uint8ClampedArray | null = null;
    let since = 0;
    for (let i = 0; i < ticks; i++) {
      // Folga minúscula contra erro de ponto flutuante na virada do quadro.
      if (await provider.draw(i / rate + 1e-6, ctx)) {
        if (pending) write(pending, (i - since) * tickMs);
        drawCaption(ctx, job.caption);
        pending = ctx.getImageData(0, 0, width, height).data;
        since = i;
      }
      onProgress((i + 1) / ticks);
    }
    if (!pending) throw new MediaError("decode-failed", "no frames");
    write(pending, (ticks - since) * tickMs);
    gif.finish();
    return { blob: new Blob([gif.bytes()], { type: "image/gif" }), ext: "gif" };
  } catch (err) {
    if (err instanceof MediaError) throw err;
    throw new MediaError("encode-failed", String(err));
  } finally {
    provider.close();
  }
}

/** Imagem parada em PNG, que preserva a transparência em volta. */
async function renderStill(job: ExportJob, visual: Visual) {
  const canvas = new OffscreenCanvas(job.size.width, job.size.height);
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new MediaError("encode-unsupported", "canvas");
  ctx.imageSmoothingQuality = "high";
  const provider = await imageFrames(visual.file, visual.mime, visual.crop, job.background);
  try {
    await provider.draw(0, ctx);
    drawCaption(ctx, job.caption);
    return { blob: await canvas.convertToBlob({ type: "image/png" }), ext: "png" };
  } catch (err) {
    throw new MediaError("encode-failed", String(err));
  } finally {
    provider.close();
  }
}

function drawCaption(ctx: OffscreenCanvasRenderingContext2D, caption: ExportJob["caption"]) {
  if (!caption) return;
  const { width, height } = ctx.canvas;
  const bandHeight = (caption.bitmap.height * width) / caption.bitmap.width;
  ctx.drawImage(caption.bitmap, 0, caption.position === "top" ? 0 : height - bandHeight, width, bandHeight);
}

function drawCropped(
  ctx: OffscreenCanvasRenderingContext2D,
  src: CanvasImageSource,
  crop: NormalizedRect,
  background: string,
) {
  const { width, height } = ctx.canvas;
  ctx.clearRect(0, 0, width, height);
  ctx.fillStyle = background;
  ctx.fillRect(0, 0, width, height);
  // Posiciona a origem inteira e deixa o canvas cortar: com a frase, o recorte pode
  // passar da borda da imagem, e retângulo de origem fora dos limites varia entre navegadores.
  ctx.drawImage(
    src,
    (-crop.left / crop.width) * width,
    (-crop.top / crop.height) * height,
    width / crop.width,
    height / crop.height,
  );
}

/**
 * Quadros de um vídeo, nos instantes `times` (segundos da origem), em ordem.
 * `canvasesAtTimestamps` decodifica em sequência em vez de buscar a cada quadro.
 */
async function videoFrames(
  file: File,
  crop: NormalizedRect,
  times: (track: { first: number; duration: number }) => number[],
  background: string,
  outWidth: number,
): Promise<FrameProvider> {
  const input = new Input({ source: new BlobSource(file), formats: ALL_FORMATS });
  const track = await input.getPrimaryVideoTrack();
  if (!track) throw new MediaError("no-media");
  const duration = Math.max(0.001, await input.computeDuration([track]));
  const first = await track.getFirstTimestamp();

  // Reduz na decodificação: o recorte precisa de ~1,5× a saída, não do 4K inteiro.
  const scale = Math.min(1, (outWidth * 1.5) / (crop.width * track.displayWidth));
  const sink = new CanvasSink(track, {
    poolSize: 2,
    width: Math.max(2, Math.round(track.displayWidth * scale)),
    height: Math.max(2, Math.round(track.displayHeight * scale)),
    fit: "fill",
  });
  const frames = sink.canvasesAtTimestamps(times({ first, duration }));

  let last: OffscreenCanvas | HTMLCanvasElement | null = null;
  return {
    async draw(_t, ctx) {
      const next = await frames.next();
      if (!next.done && next.value) last = next.value.canvas;
      if (last) drawCropped(ctx, last, crop, background);
      else {
        ctx.fillStyle = background;
        ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
      }
      return true;
    },
    close() {
      void frames.return(undefined);
      input.dispose();
    },
  };
}

/** Imagem estática, ou GIF/WebP/PNG animado via ImageDecoder (repete em loop). */
async function imageFrames(file: File, mime: string, crop: NormalizedRect, background: string): Promise<FrameProvider> {
  const animated = await openAnimated(file, mime);
  if (animated) return animatedFrames(animated, crop, background);

  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  } catch (err) {
    throw new MediaError("decode-failed", String(err));
  }
  let drawn = false;
  return {
    async draw(_t, ctx) {
      if (drawn) return false; // estática: o canvas já tem o quadro
      drawCropped(ctx, bmp, crop, background);
      drawn = true;
      return true;
    },
    close() {
      bmp.close();
    },
  };
}

function animatedFrames(
  { decoder, frameCount }: { decoder: ImageDecoder; frameCount: number },
  crop: NormalizedRect,
  background: string,
): FrameProvider {
  let index = -1;
  let frame: VideoFrame | null = null;
  let frameEnd = 0; // fim do quadro atual, em segundos de saída

  return {
    async draw(t, ctx) {
      let advanced = false;
      while (frame === null || t >= frameEnd) {
        index = (index + 1) % frameCount;
        const { image } = await decoder.decode({ frameIndex: index });
        frame?.close();
        frame = image;
        frameEnd += frameSeconds(image);
        advanced = true;
      }
      if (advanced) drawCropped(ctx, frame, crop, background);
      return advanced;
    },
    close() {
      frame?.close();
      decoder.close();
    },
  };
}
