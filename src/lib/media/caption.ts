// Frase sobre a imagem: faixa opaca (preta ou branca) com texto na cor inversa.
//
// O desenho acontece uma vez só, na thread da UI (o worker não enxerga as fontes da
// página). A prévia mostra esse canvas e a exportação recebe o mesmo bitmap, então o
// arquivo final é idêntico ao que aparece na tela.

import { CAPTION, OUTPUT } from "@/lib/limits";
import { NO_INSET, type VerticalInset } from "@/lib/media/crop";

/** Chave da fonte → variável CSS (definida em app/layout.tsx) e peso. */
export const CAPTION_FONTS = {
  simple: { cssVar: "--font-sans", weight: 700 },
  impact: { cssVar: "--font-impact", weight: 400 },
  hand: { cssVar: "--font-hand", weight: 700 },
} as const;
export type CaptionFont = keyof typeof CAPTION_FONTS;

export type CaptionPosition = "top" | "bottom";

export type Caption = {
  text: string;
  font: CaptionFont;
  /** Tamanho em px do vídeo de saída. */
  sizePx: number;
  background: "#000000" | "#ffffff";
  position: CaptionPosition;
};

export const DEFAULT_CAPTION: Caption = {
  text: "",
  font: "simple",
  sizePx: CAPTION.defaultSizePx,
  background: "#000000",
  position: "top",
};

type Measure = (text: string, sizePx: number) => number;

/** Quebra em linhas respeitando os Enter; palavra maior que a linha é partida. */
export function wrapLines(text: string, maxWidth: number, measure: (s: string) => number): string[] {
  const lines: string[] = [];
  for (const paragraph of text.trim().split(/\r?\n/)) {
    let line = "";
    for (const word of paragraph.split(/\s+/)) {
      const joined = line ? `${line} ${word}` : word;
      if (measure(joined) <= maxWidth) {
        line = joined;
        continue;
      }
      if (line) lines.push(line);
      line = "";
      for (const char of word) {
        if (line && measure(line + char) > maxWidth) {
          lines.push(line);
          line = "";
        }
        line += char;
      }
    }
    lines.push(line);
  }
  return lines;
}

/** Diminui a fonte até a faixa caber na altura máxima. */
export function fitCaption(text: string, wantedPx: number, measure: Measure) {
  const maxWidth = OUTPUT.sizePx - 2 * CAPTION.paddingX;
  const maxTextHeight = CAPTION.maxHeightPx - 2 * CAPTION.paddingY;
  let sizePx = wantedPx;
  for (;;) {
    const lineHeight = Math.round(sizePx * CAPTION.lineHeight);
    const lines = wrapLines(text, maxWidth, (s) => measure(s, sizePx));
    const fits = lines.length * lineHeight <= maxTextHeight;
    if (fits || sizePx <= CAPTION.minFitPx) {
      const visible = lines.slice(0, Math.floor(maxTextHeight / lineHeight));
      return { sizePx, lineHeight, lines: visible, heightPx: visible.length * lineHeight + 2 * CAPTION.paddingY };
    }
    sizePx = Math.max(CAPTION.minFitPx, sizePx - 2);
  }
}

/** Desenha a faixa. Devolve null quando não há texto. */
export async function renderCaption(caption: Caption): Promise<HTMLCanvasElement | null> {
  const text = caption.text.trim();
  if (!text) return null;

  const { cssVar, weight } = CAPTION_FONTS[caption.font];
  const family = getComputedStyle(document.documentElement).getPropertyValue(cssVar).trim() || "sans-serif";
  const fontAt = (px: number) => `${weight} ${px}px ${family}`;
  // Sem a fonte (ex.: offline), segue com a de reserva.
  // Carrega só a primeira família: a "Fallback" do next/font usa Arial local e, onde ela não
  // existe (Android, Linux), faria o load() rejeitar antes de a fonte de verdade chegar.
  const primary = family.split(",")[0];
  await document.fonts.load(`${weight} ${caption.sizePx}px ${primary}`, text).catch(() => {});

  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d");
  if (!ctx) return null;
  const { sizePx, lineHeight, lines, heightPx } = fitCaption(text, caption.sizePx, (s, px) => {
    ctx.font = fontAt(px);
    return ctx.measureText(s).width;
  });

  // Mudar o tamanho do canvas zera o contexto: a fonte é definida de novo depois.
  canvas.width = OUTPUT.sizePx;
  canvas.height = heightPx;
  ctx.fillStyle = caption.background;
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.fillStyle = caption.background === "#000000" ? "#ffffff" : "#000000";
  ctx.font = fontAt(sizePx);
  ctx.textAlign = "center";
  ctx.textBaseline = "alphabetic";
  // Centraliza pela métrica da fonte, não por linha, para o texto não "pular" ao digitar.
  const m = ctx.measureText("Ág");
  const baseline = (lineHeight + m.actualBoundingBoxAscent - m.actualBoundingBoxDescent) / 2;
  lines.forEach((line, i) => ctx.fillText(line, canvas.width / 2, CAPTION.paddingY + i * lineHeight + baseline));
  return canvas;
}

/** Quanto a imagem pode passar da borda, escondida atrás da faixa. */
export function captionInset(band: HTMLCanvasElement | null, position: CaptionPosition): VerticalInset {
  if (!band) return NO_INSET;
  // 1 px a menos: a imagem entra por baixo da faixa e não sobra fresta.
  const size = (band.height - 1) / OUTPUT.sizePx;
  return position === "top" ? { top: size, bottom: 0 } : { top: 0, bottom: size };
}
