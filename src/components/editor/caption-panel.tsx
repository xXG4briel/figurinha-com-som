"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Slider } from "@/components/ui/slider";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { t } from "@/lib/i18n";
import { CAPTION } from "@/lib/limits";
import { renderCaption, type Caption, type CaptionFont, type CaptionPosition } from "@/lib/media/caption";
import { BACKGROUNDS } from "@/lib/prefs";

const FONTS: CaptionFont[] = ["simple", "impact", "hand"];
const POSITIONS: CaptionPosition[] = ["top", "bottom"];

/** Faixa desenhada para a frase atual (assíncrona: pode precisar baixar a fonte). */
export function useCaptionBand(caption: Caption) {
  const [band, setBand] = useState<HTMLCanvasElement | null>(null);
  useEffect(() => {
    let current = true;
    void renderCaption(caption).then((b) => current && setBand(b));
    return () => {
      current = false;
    };
  }, [caption]);
  return caption.text.trim() ? band : null;
}

export function CaptionBand({ band, position }: { band: HTMLCanvasElement; position: CaptionPosition }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    if (!canvas) return;
    canvas.width = band.width;
    canvas.height = band.height;
    canvas.getContext("2d")?.drawImage(band, 0, 0);
  }, [band]);
  return (
    <canvas
      ref={ref}
      aria-hidden
      className={`pointer-events-none absolute inset-x-0 w-full ${position === "top" ? "top-0" : "bottom-0"}`}
    />
  );
}

type Props = { caption: Caption; /** A imagem pode ser arrastada sob a faixa. */ movable: boolean; disabled: boolean; onChange: (caption: Caption) => void };

export function CaptionPanel({ caption, movable, disabled, onChange }: Props) {
  const set = (patch: Partial<Caption>) => onChange({ ...caption, ...patch });
  return (
    <section className="flex flex-col gap-3">
      <label htmlFor="caption-text" className="text-sm font-medium">
        {t.caption.label}
      </label>
      {/* text-base: abaixo de 16px o iOS dá zoom na página ao focar. */}
      <textarea
        id="caption-text"
        rows={2}
        maxLength={CAPTION.maxChars}
        disabled={disabled}
        value={caption.text}
        placeholder={t.caption.placeholder}
        onChange={(e) => set({ text: e.target.value })}
        className="w-full resize-none rounded-lg border border-input bg-transparent px-3 py-2 text-base outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
      />
      {caption.text.trim() && (
        <>
          {movable && <p className="text-xs text-muted-foreground">{t.caption.moveHint}</p>}
          <Row label={t.caption.font}>
            <Choice
              label={t.caption.font}
              options={FONTS}
              names={t.caption.fonts}
              value={caption.font}
              disabled={disabled}
              onChange={(font) => set({ font })}
            />
          </Row>
          <div className="flex h-11 items-center gap-3">
            <span id="caption-size" className="text-sm font-medium">{t.caption.size}</span>
            <Slider
              aria-labelledby="caption-size"
              min={CAPTION.minSizePx}
              max={CAPTION.maxSizePx}
              step={2}
              disabled={disabled}
              value={[caption.sizePx]}
              onValueChange={(v) => set({ sizePx: Array.isArray(v) ? v[0] : v })}
            />
          </div>
          <Row label={t.caption.background}>
            <Choice
              label={t.caption.background}
              options={BACKGROUNDS}
              names={t.editor.backgrounds}
              value={caption.background}
              disabled={disabled}
              onChange={(background) => set({ background })}
            />
          </Row>
          <Row label={t.caption.position}>
            <Choice
              label={t.caption.position}
              options={POSITIONS}
              names={t.caption.positions}
              value={caption.position}
              disabled={disabled}
              onChange={(position) => set({ position })}
            />
          </Row>
        </>
      )}
    </section>
  );
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-3">
      <span className="text-sm font-medium">{label}</span>
      {children}
    </div>
  );
}

function Choice<T extends string>({
  label,
  options,
  names,
  value,
  disabled,
  onChange,
}: {
  label: string;
  options: readonly T[];
  names: Record<T, string>;
  value: T;
  disabled: boolean;
  onChange: (value: T) => void;
}) {
  return (
    <ToggleGroup
      variant="outline"
      spacing={0}
      aria-label={label}
      disabled={disabled}
      value={[value]}
      onValueChange={(v) => {
        const next = options.find((o) => o === v[0]);
        if (next) onChange(next);
      }}
    >
      {options.map((o) => (
        <ToggleGroupItem key={o} value={o} className="h-11 min-w-16">
          {names[o]}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  );
}
