import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { Lock, Loader2, Trash2, Plus, Info } from "lucide-react";
import {
  listLockCodes,
  createLockCode,
  deleteLockCode,
} from "@/admin/functions/smart-lock.functions";
import { Card } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";

// Daftar lock per kamar/lokasi (device_id dari Tuya). Tambahkan saat ada lock baru.
const DEVICES: { id: string; label: string }[] = [
  { id: "a38ead0ae0b9a32997znus", label: "Deluxe 205" },
  { id: "a3e2c91f203295f5281mug", label: "Family Room" },
];

const toEpoch = (local: string) => Math.floor(new Date(local).getTime() / 1000);
const fmt = (epoch: number) =>
  new Date(epoch * 1000).toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" });

function statusOf(c: { effective_time: number; invalid_time: number }) {
  const now = Math.floor(Date.now() / 1000);
  if (c.invalid_time && c.invalid_time < now) return { label: "Kedaluwarsa", cls: "bg-destructive/15 text-destructive" };
  if (c.effective_time && c.effective_time > now) return { label: "Terjadwal", cls: "bg-amber-500/15 text-amber-600" };
  return { label: "Aktif", cls: "bg-emerald-500/15 text-emerald-600" };
}

export function SmartLockPage() {
  const qc = useQueryClient();
  const [deviceId, setDeviceId] = useState(DEVICES[0].id);
  const [guest, setGuest] = useState("");
  const [pin, setPin] = useState("");
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");

  const deviceLabel = DEVICES.find((d) => d.id === deviceId)?.label ?? "";

  const listFn = useServerFn(listLockCodes);
  const createFn = useServerFn(createLockCode);
  const deleteFn = useServerFn(deleteLockCode);

  const { data: codes = [], isLoading, isError, error } = useQuery({
    queryKey: ["lock-codes", deviceId],
    queryFn: () => listFn({ data: { deviceId } }),
  });

  const createMut = useMutation({
    mutationFn: () =>
      createFn({
        data: {
          deviceId,
          name: `${deviceLabel} · ${guest || "Tamu"}`,
          pin,
          start: toEpoch(start),
          end: toEpoch(end),
        },
      }),
    onSuccess: () => {
      toast.success("PIN dibuat & dikirim ke lock.");
      setGuest("");
      setPin("");
      setStart("");
      setEnd("");
      qc.invalidateQueries({ queryKey: ["lock-codes", deviceId] });
    },
    onError: (e: Error) => toast.error(`Gagal membuat PIN: ${e.message}`),
  });

  const deleteMut = useMutation({
    mutationFn: (passwordId: number) => deleteFn({ data: { deviceId, passwordId } }),
    onSuccess: () => {
      toast.success("PIN dihapus dari lock.");
      qc.invalidateQueries({ queryKey: ["lock-codes", deviceId] });
    },
    onError: (e: Error) => toast.error(`Gagal menghapus: ${e.message}`),
  });

  const canSubmit = pin && start && end && !createMut.isPending;

  return (
    <div className="p-4 md:p-6 space-y-5">
      <header className="flex items-center gap-2">
        <Lock className="w-5 h-5 text-primary" />
        <div>
          <h1 className="text-xl font-semibold">Smart Lock PIN</h1>
          <p className="text-sm text-muted-foreground">
            Kelola kode akses tamu &amp; karyawan langsung di lock (Deon/Tuya).
          </p>
        </div>
      </header>

      <div className="flex items-start gap-2 rounded-lg border bg-muted/40 p-3 text-sm">
        <Info className="w-4 h-4 mt-0.5 shrink-0 text-muted-foreground" />
        <span>
          Kode dibuat &amp; dikirim ke lock lewat Tuya. Hapus kode yang sudah tidak dipakai agar tidak menumpuk di lock.
        </span>
      </div>

      <div className="grid gap-5 lg:grid-cols-[360px_1fr]">
        <Card className="p-5">
          <h2 className="text-base font-semibold mb-1">PIN baru</h2>
          <p className="text-xs text-muted-foreground mb-4">Kode langsung aktif di lock terpilih.</p>
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (canSubmit) createMut.mutate();
            }}
          >
            <div className="space-y-1.5">
              <Label>Lock</Label>
              <Select value={deviceId} onValueChange={setDeviceId}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {DEVICES.map((d) => (
                    <SelectItem key={d.id} value={d.id}>
                      {d.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="guest">Nama tamu / karyawan</Label>
              <Input id="guest" value={guest} onChange={(e) => setGuest(e.target.value)} placeholder="mis. Budi — Kamar 3" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pin">PIN (4–10 digit)</Label>
              <Input id="pin" inputMode="numeric" value={pin} onChange={(e) => setPin(e.target.value)} placeholder="mis. 4821" />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="space-y-1.5">
                <Label htmlFor="start">Mulai</Label>
                <Input id="start" type="datetime-local" value={start} onChange={(e) => setStart(e.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="end">Berakhir</Label>
                <Input id="end" type="datetime-local" value={end} onChange={(e) => setEnd(e.target.value)} />
              </div>
            </div>
            <Button type="submit" className="w-full" disabled={!canSubmit}>
              {createMut.isPending ? (
                <>
                  <Loader2 className="w-4 h-4 mr-2 animate-spin" /> Mengirim ke lock…
                </>
              ) : (
                <>
                  <Plus className="w-4 h-4 mr-2" /> Buat PIN di lock
                </>
              )}
            </Button>
          </form>
        </Card>

        <Card className="p-5">
          <h2 className="text-base font-semibold mb-1">Kode aktif — {deviceLabel}</h2>
          <p className="text-xs text-muted-foreground mb-4">Daftar kode yang tersimpan di lock ini.</p>

          {isLoading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="w-6 h-6 animate-spin text-muted-foreground" />
            </div>
          ) : isError ? (
            <p className="text-sm text-destructive">{(error as Error).message}</p>
          ) : codes.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">Belum ada kode di lock ini.</p>
          ) : (
            <ul className="space-y-2">
              {codes.map((c) => {
                const st = statusOf(c);
                return (
                  <li key={c.id} className="flex items-center justify-between gap-3 rounded-lg border p-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="font-medium truncate">{c.name}</span>
                        <Badge variant="secondary" className={st.cls}>{st.label}</Badge>
                      </div>
                      <div className="text-xs text-muted-foreground tabular-nums">
                        {fmt(c.effective_time)} → {fmt(c.invalid_time)}
                      </div>
                    </div>
                    <Button
                      variant="ghost"
                      size="icon"
                      onClick={() => deleteMut.mutate(c.id)}
                      disabled={deleteMut.isPending}
                      aria-label="Hapus kode"
                    >
                      <Trash2 className="w-4 h-4 text-destructive" />
                    </Button>
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}
