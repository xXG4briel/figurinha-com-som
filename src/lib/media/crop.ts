// Matemática do enquadramento 1:1. Pura, sem DOM.
//
// O estado é independente de resolução: `cx`/`cy` em [0, 1] dizem onde o quadrado
// está dentro da folga (0 = encostado à esquerda/topo, 1 = à direita/base) e `zoom`
// ≥ 1 encolhe o lado do quadrado em relação ao menor lado da origem.
//
// No modo "inteira" não há recorte: o quadro segue a proporção da imagem e a faixa da
// frase soma altura (`frameFor`).

import { CROP, OUTPUT } from "@/lib/limits";

export type CropState = { cx: number; cy: number; zoom: number };

/**
 * Folga vertical extra, em frações do quadrado: a imagem pode passar da borda até esse
 * tanto porque uma faixa opaca cobre o vão. `cy` = 0,5 centraliza na área descoberta.
 */
export type VerticalInset = { top: number; bottom: number };
export const NO_INSET: VerticalInset = { top: 0, bottom: 0 };

/** Retângulo normalizado (frações da origem). Pode sair de [0, 1] por causa da faixa da frase. */
export type NormalizedRect = { left: number; top: number; width: number; height: number };

export const CENTERED: CropState = { cx: 0.5, cy: 0.5, zoom: 1 };

const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v));

/** Quadrado em pixels da origem. */
export function cropRect(w: number, h: number, c: CropState, inset: VerticalInset = NO_INSET) {
  const size = Math.min(w, h) / clamp(c.zoom, 1, CROP.maxZoom);
  const slackX = w - size;
  const slackY = h - size + (inset.top + inset.bottom) * size;
  return { x: clamp(c.cx, 0, 1) * slackX, y: clamp(c.cy, 0, 1) * slackY - inset.top * size, size, slackX, slackY };
}

export function toNormalized(w: number, h: number, c: CropState, inset: VerticalInset = NO_INSET): NormalizedRect {
  const r = cropRect(w, h, c, inset);
  return { left: r.x / w, top: r.y / h, width: r.size / w, height: r.size / h };
}

/**
 * Arrasto: o dedo move a imagem, então o quadrado anda no sentido oposto.
 * `dx`/`dy` em px da tela; `viewPx` é o lado do quadrado na tela.
 */
export function panBy(
  w: number,
  h: number,
  c: CropState,
  dx: number,
  dy: number,
  viewPx: number,
  inset: VerticalInset = NO_INSET,
): CropState {
  const { size, slackX, slackY } = cropRect(w, h, c, inset);
  const scale = size / viewPx; // px da origem por px da tela
  return {
    ...c,
    cx: slackX > 0 ? clamp(c.cx - (dx * scale) / slackX, 0, 1) : 0.5,
    cy: slackY > 0 ? clamp(c.cy - (dy * scale) / slackY, 0, 1) : 0.5,
  };
}

/** Quadro final: proporção (em px na largura padrão) e a parte da origem que ele cobre. */
export type Frame = { width: number; height: number; rect: NormalizedRect };

export function frameFor(w: number, h: number, c: CropState, inset: VerticalInset, whole: boolean): Frame {
  const side = OUTPUT.sizePx;
  if (!whole) return { width: side, height: side, rect: toNormalized(w, h, c, inset) };
  const mediaHeight = (side * h) / w;
  const height = mediaHeight + (inset.top + inset.bottom) * side;
  return {
    width: side,
    height,
    rect: { left: 0, top: (-inset.top * side) / mediaHeight, width: 1, height: height / mediaHeight },
  };
}

/** Tamanho do arquivo, com lados pares (exigência do H.264). */
export function outputSize(frame: Frame, maxSide: number) {
  const scale = Math.min(1, maxSide / Math.max(frame.width, frame.height));
  const even = (v: number) => Math.max(16, 2 * Math.round((v * scale) / 2));
  return { width: even(frame.width), height: even(frame.height) };
}

/** Posição CSS (em %) da mídia dentro do quadro, para a área visível ser exatamente `rect`. */
export function previewStyle(rect: NormalizedRect) {
  return {
    width: `${100 / rect.width}%`,
    height: `${100 / rect.height}%`,
    left: `${(-rect.left / rect.width) * 100}%`,
    top: `${(-rect.top / rect.height) * 100}%`,
  };
}
