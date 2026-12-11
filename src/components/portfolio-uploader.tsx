"use client";

import { useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { CheckCircle2, ChevronLeft, ChevronRight, ImagePlus, Plus, Star, Trash2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { addPortfolioItem, deletePortfolioItem, reorderPortfolio } from "@/lib/actions/portfolio";
import { makePortfolioCover, movePortfolioItem } from "@/lib/portfolio-order";
import { createClient } from "@/lib/supabase/client";
import { prepareImage } from "@/lib/image-prep";
import { useDragReorder } from "@/components/use-drag-reorder";
import { cn } from "@/lib/utils";
import {
  PORTFOLIO_ACCEPT,
  PORTFOLIO_BUCKET,
  portfolioFileError,
  portfolioPath,
} from "@/lib/portfolio-media";
import type { PublicPortfolioItem } from "@/lib/public-columns";

type PortfolioItem = PublicPortfolioItem;

const CONNECTION_LOST = "the connection dropped before it saved. Check your connection and try again.";

export function PortfolioUploader({
  providerId,
  userId,
  items,
}: {
  providerId: string;
  userId: string;
  items: PortfolioItem[];
}) {
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [caption, setCaption] = useState("");
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [added, setAdded] = useState<number | null>(null);
  // The item waiting for "Remove it?" confirmation, and any error from removing it.
  const [confirming, setConfirming] = useState<PortfolioItem | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);
  // The order shown while a new one saves; dropped once the page refreshes
  // with the saved order (or a different set of photos).
  const serverKey = items.map((i) => i.id).join(",");
  const [localOrder, setLocalOrder] = useState<{ key: string; ids: string[] } | null>(null);
  const [orderError, setOrderError] = useState<string | null>(null);
  const [orderSaved, setOrderSaved] = useState<string | null>(null);
  const ids = localOrder?.key === serverKey ? localOrder.ids : items.map((i) => i.id);
  const { order, draggingId, gridRef, tileHandlers } = useDragReorder({
    ids,
    disabled: pending || ids.length < 2,
    onReorder: (next) => saveOrder(next, "Order saved."),
  });
  const byId = new Map(items.map((i) => [i.id, i]));
  // While a photo is being dragged this is the live preview of the new order.
  const ordered = order.map((id) => byId.get(id)).filter((i): i is PortfolioItem => Boolean(i));
  // The listing card shows the first photo (videos are skipped).
  const coverId = ordered.find((i) => i.media_type === "image")?.id;

  // Choosing files starts the upload: on phones a separate "Upload" button
  // after the picker was easy to miss, and nothing looked like it happened.
  function uploadFiles(files: File[]) {
    if (!files.length) return;
    setError(null);
    setAdded(null);
    startTransition(async () => {
      let ok = 0;
      const failures: string[] = [];
      for (const [i, picked] of files.entries()) {
        setProgress({ done: i, total: files.length });
        // Smaller, and no location data, before it leaves the phone.
        const file = await prepareImage(picked);
        const fileError = portfolioFileError(file);
        if (fileError) {
          failures.push(`${file.name}: ${fileError}`);
          continue;
        }
        // Straight to storage: server actions can't take bodies over 1 MB.
        const path = portfolioPath(userId, providerId, file.type);
        // A dropped connection can make Safari's fetch throw instead of
        // returning an error: catch it so the vendor is told and can retry.
        let uploadError: { message: string } | null = null;
        try {
          ({ error: uploadError } = await createClient()
            .storage.from(PORTFOLIO_BUCKET)
            .upload(path, file, { contentType: file.type }));
        } catch {
          failures.push(`${file.name}: ${CONNECTION_LOST}`);
          continue;
        }
        if (uploadError) {
          // The raw error ("Load failed", "Failed to fetch") means nothing to a vendor.
          failures.push(`${file.name}: couldn't upload. Check your connection and try again.`);
          continue;
        }
        // A dropped connection makes the server action call throw (19 Nov:
        // "Failed to fetch" on Android). Catch it so the rest of the batch
        // still runs and the vendor sees what didn't save.
        let res: Awaited<ReturnType<typeof addPortfolioItem>>;
        try {
          res = await addPortfolioItem(providerId, { path, type: file.type, caption });
        } catch {
          failures.push(`${file.name}: ${CONNECTION_LOST}`);
          continue;
        }
        if (res?.error) failures.push(`${file.name}: ${res.error}`);
        else ok++;
      }
      setProgress(null);
      if (fileRef.current) fileRef.current.value = "";
      if (ok) {
        setCaption("");
        setAdded(ok);
        router.refresh();
      }
      if (failures.length) setError(failures.join(" "));
    });
  }

  function saveOrder(next: string[], message: string) {
    setOrderError(null);
    setOrderSaved(null);
    setAdded(null);
    setLocalOrder({ key: serverKey, ids: next });
    startTransition(async () => {
      try {
        const res = await reorderPortfolio(providerId, next);
        if (res?.error) {
          setLocalOrder(null);
          setOrderError(res.error);
          return;
        }
      } catch {
        setLocalOrder(null);
        setOrderError(`Couldn't save the order: ${CONNECTION_LOST}`);
        return;
      }
      setOrderSaved(message);
      router.refresh();
    });
  }

  function askRemove(item: PortfolioItem) {
    setRemoveError(null);
    setConfirming(item);
  }

  function remove(id: string) {
    setRemoveError(null);
    setAdded(null);
    startTransition(async () => {
      try {
        const res = await deletePortfolioItem(id);
        if (res?.error) {
          setRemoveError(res.error);
          return;
        }
      } catch {
        setRemoveError(`Couldn't remove it: ${CONNECTION_LOST}`);
        return;
      }
      setConfirming(null);
      router.refresh();
    });
  }

  return (
    <div>
      <div className="mb-6 flex flex-col gap-3 rounded-2xl border border-dashed border-border p-4">
        <input
          ref={fileRef}
          type="file"
          accept={PORTFOLIO_ACCEPT}
          multiple
          className="sr-only"
          aria-label="Choose photos or videos"
          onChange={(e) => uploadFiles(Array.from(e.target.files ?? []))}
        />
        <Input
          placeholder="Caption for these photos (optional)"
          value={caption}
          onChange={(e) => setCaption(e.target.value)}
          disabled={pending}
        />
        <Button size="lg" className="w-full" disabled={pending} onClick={() => fileRef.current?.click()}>
          <ImagePlus />{" "}
          {progress ? `Uploading ${progress.done + 1} of ${progress.total}…` : pending ? "Uploading…" : "Add photos or videos"}
        </Button>
        <p className="text-xs text-muted-foreground">
          Choose one or more from your phone or computer. Photos up to 10 MB, short clips (MP4, MOV, WEBM) up to 50 MB.
        </p>
      </div>
      <div aria-live="polite">
        {added !== null && (
          <p className="mb-4 flex items-center gap-2 text-sm text-success">
            <CheckCircle2 className="size-4" aria-hidden /> {added === 1 ? "Photo added." : `${added} photos added.`}
          </p>
        )}
        {error && (
          <p role="alert" className="mb-4 text-sm text-destructive">
            {error}
          </p>
        )}
        {orderSaved && (
          <p className="mb-4 flex items-center gap-2 text-sm text-success">
            <CheckCircle2 className="size-4" aria-hidden /> {orderSaved}
          </p>
        )}
        {orderError && (
          <p role="alert" className="mb-4 text-sm text-destructive">
            {orderError}
          </p>
        )}
      </div>
      {items.length > 1 && (
        <p className="mb-3 text-xs text-muted-foreground">
          Your first photo is your cover. Drag photos to reorder (on a phone, press and hold first), or use the
          arrows. Tap the star to make a photo your cover.
        </p>
      )}

      {items.length === 0 ? (
        <p className="text-sm text-muted-foreground">
          <Plus className="mr-1 inline h-4 w-4" /> Add your first photo or video clip above.
        </p>
      ) : (
        <div ref={gridRef} className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {ordered.map((item, index) => (
            <div
              key={item.id}
              data-item-id={item.id}
              // Only photos can be picked up: video controls fill the tile, so
              // videos move with the arrows (photos can still be dropped there).
              {...(ordered.length > 1 && item.media_type === "image" ? tileHandlers : {})}
              className={cn(
                "group relative aspect-square overflow-hidden rounded-xl transition-[scale,opacity,box-shadow]",
                ordered.length > 1 && "select-none [-webkit-touch-callout:none]",
                ordered.length > 1 && item.media_type === "image" && !pending && "cursor-grab",
                draggingId === item.id && "z-10 scale-105 cursor-grabbing opacity-80 shadow-lg ring-2 ring-primary"
              )}
            >
              {item.media_type === "video" ? (
                <video
                  src={item.media_url}
                  muted
                  playsInline
                  preload="metadata"
                  controls
                  className="h-full w-full bg-black object-cover"
                />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={item.media_url}
                  alt={item.caption ?? ""}
                  draggable={false}
                  className="pointer-events-none h-full w-full object-cover"
                />
              )}
              {/* Always visible on touch screens (there's no hover there); on
                  mouse devices it appears on hover or keyboard focus. */}
              <button
                type="button"
                onClick={() => askRemove(item)}
                disabled={pending}
                aria-label={item.media_type === "video" ? "Remove video" : "Remove photo"}
                className="absolute top-1 right-1 flex size-9 items-center justify-center rounded-full bg-black/60 text-white transition-opacity focus-visible:opacity-100 disabled:opacity-50 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100"
              >
                <Trash2 className="size-4" aria-hidden />
              </button>
              {item.id === coverId && (
                <span className="absolute top-1 left-1 flex items-center gap-1 rounded-full bg-black/60 px-2 py-1 text-xs font-semibold text-white">
                  <Star className="size-3 fill-current" aria-hidden /> Cover
                </span>
              )}
              {ordered.length > 1 && (
                <div className="absolute inset-x-1 bottom-1 flex items-center justify-between gap-1">
                  <button
                    type="button"
                    onClick={() => saveOrder(movePortfolioItem(ids, item.id, -1), "Order saved.")}
                    disabled={pending || index === 0}
                    aria-label={`Move ${item.media_type === "video" ? "video" : "photo"} ${index + 1} earlier`}
                    className="flex size-9 items-center justify-center rounded-full bg-black/60 text-white disabled:opacity-30"
                  >
                    <ChevronLeft className="size-4" aria-hidden />
                  </button>
                  {item.media_type === "image" && item.id !== coverId && (
                    <button
                      type="button"
                      onClick={() => saveOrder(makePortfolioCover(ids, item.id), "Cover photo updated.")}
                      disabled={pending}
                      aria-label={`Make photo ${index + 1} your cover`}
                      className="flex h-9 min-w-9 items-center justify-center gap-1 rounded-full bg-black/60 px-2.5 text-xs font-semibold text-white disabled:opacity-50"
                    >
                      {/* Icon only on phones, where two tiles share the width. */}
                      <Star className="size-3.5" aria-hidden /> <span className="hidden sm:inline">Make cover</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => saveOrder(movePortfolioItem(ids, item.id, 1), "Order saved.")}
                    disabled={pending || index === ordered.length - 1}
                    aria-label={`Move ${item.media_type === "video" ? "video" : "photo"} ${index + 1} later`}
                    className="flex size-9 items-center justify-center rounded-full bg-black/60 text-white disabled:opacity-30"
                  >
                    <ChevronRight className="size-4" aria-hidden />
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      <Dialog
        open={confirming !== null}
        onOpenChange={(open) => {
          if (!open && !pending) setConfirming(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Remove this {confirming?.media_type === "video" ? "video" : "photo"}?</DialogTitle>
            <DialogDescription>
              It will be taken off your listing straight away. This can&apos;t be undone, but you can upload it again.
            </DialogDescription>
          </DialogHeader>
          {removeError && (
            <p role="alert" className="text-sm text-destructive">
              {removeError}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button variant="outline" disabled={pending} onClick={() => setConfirming(null)}>
              Cancel
            </Button>
            <Button variant="destructive" disabled={pending} onClick={() => confirming && remove(confirming.id)}>
              {pending ? "Removing…" : "Remove"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
