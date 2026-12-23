"use client";

import { DownloadIcon, ImagePlayIcon, MusicIcon } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { t } from "@/lib/i18n";
import { MB } from "@/lib/limits";
import type { ExportedFile, ExportResult } from "@/lib/media/protocol";
import { saveFile } from "@/lib/save";

type Props = {
  result: ExportResult;
  silent: boolean;
  previewUrl: string | null;
  stamp: string;
  onMakeGif: () => void;
  onBack: () => void;
  onAgain: () => void;
};

const formatSize = (bytes: number) =>
  bytes < MB
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / MB).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} MB`;

async function save(file: ExportedFile, name: string) {
  try {
    await saveFile(file.blob, name);
  } catch {
    toast.error(t.errors["encode-failed"]);
  }
}

export function DonePanel({ result, silent, previewUrl, stamp, onMakeGif, onBack, onAgain }: Props) {
  const { video, audio, image, gif } = result;
  return (
    <Card>
      <CardContent className="flex flex-col gap-5">
        <h2 className="text-xl font-semibold tracking-tight">{t.done.title}</h2>

        {previewUrl && image && (
          // eslint-disable-next-line @next/next/no-img-element -- blob local, sem otimização
          <img src={previewUrl} alt="" className="mx-auto max-h-[65dvh] max-w-full rounded-lg bg-muted" />
        )}
        {previewUrl && video && (
          <video
            src={previewUrl}
            autoPlay
            loop
            muted
            playsInline
            className="mx-auto max-h-[65dvh] max-w-full rounded-lg bg-muted"
          />
        )}

        <div className="flex flex-col gap-2">
          {image && (
            <Button className="h-11 w-full" onClick={() => save(image, `figurinha-${stamp}.${image.ext}`)}>
              <DownloadIcon />
              {t.done.saveImage}
            </Button>
          )}
          {video && (
            <Button className="h-11 w-full" onClick={() => save(video, `figurinha-${stamp}.${video.ext}`)}>
              <DownloadIcon />
              {t.done.saveVideo}
            </Button>
          )}
          {gif && (
            <Button variant="outline" className="h-11 w-full" onClick={() => save(gif, `figurinha-${stamp}.${gif.ext}`)}>
              <DownloadIcon />
              {t.done.saveGif(formatSize(gif.blob.size))}
            </Button>
          )}
          {silent && !gif && (
            <Button variant="outline" className="h-11 w-full" onClick={onMakeGif}>
              <ImagePlayIcon />
              {t.done.makeGif}
            </Button>
          )}
          {audio && (
            <Button
              variant={video ? "outline" : "default"}
              className="h-11 w-full"
              onClick={() => save(audio, `som-${stamp}.${audio.ext}`)}
            >
              <MusicIcon />
              {t.done.saveAudio(audio.ext)}
            </Button>
          )}
        </div>

        <div className="flex flex-col gap-4 text-sm">
          {silent && <HowTo title={t.done.howImageTitle} steps={t.done.howImage} />}
          {video && !silent && <HowTo title={t.done.howVideoTitle} steps={t.done.howVideo} />}
          {audio && <HowTo title={t.done.howAudioTitle} steps={t.done.howAudio} />}
          <p className="text-xs text-muted-foreground">{silent ? t.done.noteSilent : t.done.note}</p>
        </div>

        <div className="grid grid-cols-2 gap-2">
          <Button variant="outline" className="h-11" onClick={onBack}>
            {t.done.back}
          </Button>
          <Button variant="ghost" className="h-11" onClick={onAgain}>
            {t.done.again}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}

function HowTo({ title, steps }: { title: string; steps: readonly string[] }) {
  return (
    <section className="flex flex-col gap-2">
      <h3 className="font-medium">{title}</h3>
      <ol className="list-decimal space-y-1 pl-5 text-muted-foreground">
        {steps.map((s) => (
          <li key={s}>{s}</li>
        ))}
      </ol>
    </section>
  );
}
