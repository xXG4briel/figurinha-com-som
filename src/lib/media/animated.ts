// Imagens animadas (GIF/WebP/PNG) via ImageDecoder. Roda no worker.

/** Decoder pronto, ou null se a imagem é estática ou o navegador não lê animação. */
export async function openAnimated(file: File, mime: string): Promise<{ decoder: ImageDecoder; frameCount: number } | null> {
  if (mime === "image/jpeg" || typeof ImageDecoder === "undefined") return null;
  if (!(await ImageDecoder.isTypeSupported(mime))) return null;
  const decoder = new ImageDecoder({ data: await file.arrayBuffer(), type: mime });
  try {
    await decoder.tracks.ready;
    await decoder.completed;
  } catch {
    decoder.close();
    return null;
  }
  const track = decoder.tracks.selectedTrack;
  if (!track || !track.animated || track.frameCount < 2) {
    decoder.close();
    return null;
  }
  return { decoder, frameCount: track.frameCount };
}

/** Duração do quadro em segundos. Navegadores tratam atrasos muito curtos como 100 ms. */
export function frameSeconds(frame: VideoFrame) {
  const us = frame.duration ?? 0;
  return us >= 20_000 ? us / 1e6 : 0.1;
}

/**
 * Duração, em segundos, para a animação fechar o ciclo sem corte: voltas inteiras até
 * passar de `minS`, limitada a `maxS`.
 */
export async function loopSeconds(file: File, mime: string, minS: number, maxS: number): Promise<number> {
  const animated = await openAnimated(file, mime);
  if (!animated) return minS;
  const { decoder, frameCount } = animated;
  try {
    let total = 0;
    for (let i = 0; i < frameCount && total < maxS; i++) {
      const { image } = await decoder.decode({ frameIndex: i });
      total += frameSeconds(image);
      image.close();
    }
    return Math.min(maxS, total * Math.ceil(minS / total));
  } finally {
    decoder.close();
  }
}
