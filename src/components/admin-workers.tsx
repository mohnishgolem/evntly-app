"use client";

import { useActionState, useTransition, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { addOutreachWorker, setOutreachWorkerActive, type AdminWorkerState } from "@/lib/actions/admin-workers";

export function AddWorkerForm() {
  const [state, action, pending] = useActionState<AdminWorkerState, FormData>(addOutreachWorker, null);
  return (
    <form action={action} className="surface-raised rounded-card space-y-4 p-5">
      <p className="text-sm text-muted-foreground">
        They sign up for a normal Evntly account first. Then add them here by that email. They&apos;ll only see their own link and the
        vendors who came through it, at evntlyapp.com/worker.
      </p>
      <div className="grid gap-4 sm:grid-cols-3">
        <div className="space-y-1.5">
          <Label htmlFor="worker-name">Name</Label>
          <Input id="worker-name" name="name" required maxLength={60} placeholder="Jane Pangilinan" />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="worker-email">Their account email</Label>
          <Input id="worker-email" name="email" type="email" required maxLength={254} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="worker-target">Target (submitted listings)</Label>
          <Input id="worker-target" name="target" type="number" inputMode="numeric" min={1} max={10000} defaultValue={200} />
        </div>
      </div>
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={pending} className="min-h-11">
          {pending ? "Adding…" : "Add worker"}
        </Button>
        <p role="status" className={state?.error ? "text-sm text-destructive" : "text-sm text-success-text"}>
          {state?.error ?? state?.success}
        </p>
      </div>
    </form>
  );
}

export function WorkerToggle({ userId, active, name }: { userId: string; active: boolean; name: string }) {
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  return (
    <span className="flex items-center gap-2">
      <Button
        type="button"
        variant="outline"
        size="sm"
        disabled={pending}
        aria-label={`${active ? "Switch off" : "Switch on"} ${name}`}
        onClick={() =>
          start(async () => {
            const res = await setOutreachWorkerActive(userId, !active);
            setError(res?.error ?? null);
          })
        }
      >
        {pending ? "Saving…" : active ? "Switch off" : "Switch on"}
      </Button>
      {error && <span className="text-xs text-destructive">{error}</span>}
    </span>
  );
}
