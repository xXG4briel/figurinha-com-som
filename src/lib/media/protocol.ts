// Contrato entre a UI e o worker de mídia. Só tipos (nada de Mediabunny aqui).

import type { MediaErrorCode } from "@/lib/errors";
import type { CaptionPosition } from "@/lib/media/caption";
import type { NormalizedRect } from "@/lib/media/crop";
import type { Peaks } from "@/lib/media/peaks";
import type { ProbeResult } from "@/lib/media/probe";

export type { ProbeResult };

export type ExportJob = {
  /** Parte visual: vídeo, imagem estática ou animada (GIF/WebP). Sem ela, só sai áudio. */
  visual: { file: File; kind: "video" | "image"; mime: string; crop: NormalizedRect } | null;
  /** Faixa da frase já desenhada, ocupa a largura toda. Fica por cima de todos os quadros. */
  caption: { bitmap: ImageBitmap; position: CaptionPosition } | null;
  /** Origem do som (pode ser o próprio vídeo). Sem ela, o vídeo sai mudo. */
  audio: { file: File } | null;
  /** Trecho da origem com tempo (áudio separado, ou o vídeo). */
  startMs: number;
  endMs: number;
  /**
   * true: o vídeo segue o recorte (é a própria origem com tempo).
   * false: o vídeo começa do 0 e repete enquanto durar o áudio separado.
   */
  videoFollowsTrim: boolean;
  /** Tamanho do arquivo visual, em px. */
  size: { width: number; height: number };
  /** Cor CSS; "transparent" só vale para PNG e GIF (MP4 não tem alfa). */
  background: string;
  /** Animação sem som: ignora startMs/endMs e dura voltas inteiras do GIF. */
  loopImage: boolean;
  /** Arquivo visual principal. PNG sai sem som. */
  format: "mp4" | "png";
  /** Gera também um GIF, com tamanho e fundo próprios. */
  gif: { size: { width: number; height: number }; background: string } | null;
  wantAudio: boolean;
};

export type ExportedFile = { blob: Blob; ext: string };
export type ExportResult = { video: ExportedFile | null; audio: ExportedFile | null; image: ExportedFile | null; gif: ExportedFile | null };

export type WorkerRequest =
  | { id: number; type: "probe"; file: File }
  | { id: number; type: "waveform"; file: File }
  | { id: number; type: "export"; job: ExportJob };

export type WorkerResultMap = {
  probe: ProbeResult;
  waveform: Peaks | null;
  export: ExportResult;
};

export type WorkerResponse =
  | { id: number; type: "result"; value: WorkerResultMap[keyof WorkerResultMap] }
  | { id: number; type: "progress"; value: number }
  | { id: number; type: "error"; code: MediaErrorCode; detail?: string };
