import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { format } from "date-fns";
import { id as idLocale } from "date-fns/locale";
import { Lock, Loader2, Trash2, Plus, Info, RefreshCw, Calendar as CalendarIcon } from "lucide-react";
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
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Calendar } from "@/components/ui/calendar";

// Daftar lock per kamar/lokasi (device_id dari Tuya). Tambahkan saat ada lock baru.
const DEVICES: { id: string; label: string }[] = [
  { id: "a38ead0ae0b9a32997znus", label: "Deluxe 205" },
  { id: "a3e2c91f203295f5281mug", label: "Family Room" },
];

const randomPin = () => String(Math.floor(1000000 + Math.random() * 9000000)); // 7 digit (lock WiFi)

function combine(date: Date | undefined, time: string): number | null {
  if (!date || !time) return null;
  const [h, m] = time.split(":").map(Number);
  if (Number.isNaN(h) || Number.isNaN(m)) return null;
  const d = new Date(date);
  d.setHours(h, m, 0, 0);
  return Math.floor(d.getTime() / 1000);
}

const fmt = (epoch: number) =>
  new Date(epoch * 1000).toLocaleString("id-ID", { dateStyle: "medium", timeStyle: "short" });

function statusOf(c: { effective_time: number; invalid_time: number }) {
  const now = Math.floor(Date.now() / 1000);
  if (c.invalid_time && c.invalid_time < now) return { label: "Kedaluwarsa", cls: "bg-destructive/15 text-destructive" };
  if (c.effective_time && c.effective_time > now) return { label: "Terjadwal", cls: "bg-amber-500/15 text-amber-600" };
  return { label: "Aktif", cls: "bg-emerald-500/15 text-emerald-600" };
}

/** Date + time picker berkalender untuk satu field. */
function DateTimeField({
  label,
  date,
  time,
  onDate,
  onTime,
}: {
  label: string;
  date: Date | undefined;
  time: string;
  onDate: (d: Date | undefined) => void;
  onTime: (t: string) => void;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="space-y-1.5">
      <Label>{label}</Label>
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button type="button" variant="outline" className="w-full justify-start font-normal">
            <CalendarIcon className="w-4 h-4 mr-2 shrink-0 opacity-70" />
            {date ? format(date, "d MMM yyyy", { locale: idLocale }) : "Pilih tanggal"}
            {date && time ? ` · ${time}` : ""}
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-auto p-0" align="start">
          <Calendar mode="single" selected={date} onSelect={onDate} initialFocus />
          <div className="flex items-center gap-2 border-t p-3">
            <Label htmlFor={`time-${label}`} className="text-xs text-muted-foreground">
              Jam
            </Label>
            <Input
              id={`time-${label}`}
              type="time"
              value={time}
              onChange={(e) => onTime(e.target.value)}
              className="h-8"
            />
          </div>
        </PopoverContent>
      </Popover>
    </div>
  );
}

export function SmartLockPage() {
  const qc = useQueryClient();
  const [deviceId, setDeviceId] = useState(DEVICES[0].id);
  const [guest, setGuest] = useState("");

  // PIN: mode otomatis vs manual
  const [pinMode, setPinMode] = useState<"auto" | "manual">("auto");
  const [autoPin, setAutoPin] = useState(randomPin);
  const [manualPin, setManualPin] = useState("");
  const pin = pinMode === "auto" ? autoPin : manualPin;

  // Tanggal & jam (kalender)
  const [startDate, setStartDate] = useState<Date | undefined>(new Date());
  const [startTime, setStartTime] = useState("14:00");
  const [endDate, setEndDate] = useState<Date | undefined>();
  const [endTime, setEndTime] = useState("12:00");

  const deviceLabel = DEVICES.find((d) => d.id === deviceId)?.label ?? "";

  const listFn = useServerFn(listLockCodes);
  const createFn = useServerFn(createLockCode);
  const deleteFn = useServerFn(deleteLockCode);

  const { data: codes = [], isLoading, isError, error } = useQuery({
    queryKey: ["lock-codes", deviceId],
    queryFn: () => listFn({ data: { deviceId } }),
  });

  const createMut = useMutation({
    mutationFn: () => {
      const start = combine(startDate, startTime);
      const end = combine(endDate, endTime);
      if (!start || !end) throw new Error("Lengkapi tanggal & jam mulai dan berakhir.");
      return createFn({
        data: { deviceId, name: `${deviceLabel} · ${guest || "Tamu"}`, pin, start, end },
      });
    },
    onSuccess: () => {
      toast.success(`PIN ${pin} dibuat & dikirim ke lock.`);
      setGuest("");
      setManualPin("");
      setAutoPin(randomPin());
      setEndDate(undefined);
      qc.invalidateQueries({ queryKey: ["lock-codes", deviceId] });
    },
    onError: (e: Error) => toast.error(`Gagal membuat PIN: ${e.message}`),
  });

  const deleteMut = useMutation({
    mutationFn: (passwordId: number) => deleteFn({ data: { deviceId, passwordId } }),
    onSuccess: (res: any) => {
      if (res?.alreadyExpired) toast.info("Kode sudah kedaluwarsa — otomatis nonaktif di lock.");
      else toast.success("PIN dihapus dari lock.");
      qc.invalidateQueries({ queryKey: ["lock-codes", deviceId] });
    },
    onError: (e: Error) => toast.error(`Gagal menghapus: ${e.message}`),
  });

  const pinValid = /^\d{7}$/.test(pin);
  const canSubmit = pinValid && startDate && startTime && endDate && endTime && !createMut.isPending;

  // Kode kedaluwarsa sudah otomatis nonaktif di lock & tidak bisa dihapus via Tuya — sembunyikan.
  const nowSec = Math.floor(Date.now() / 1000);
  const activeCodes = codes.filter((c) => !c.invalid_time || c.invalid_time >= nowSec);
  const expiredCount = codes.length - activeCodes.length;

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

      <div className="grid gap-5 lg:grid-cols-[380px_1fr]">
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

            {/* Pilihan PIN: otomatis vs pilih sendiri */}
            <div className="space-y-1.5">
              <Label>Kode PIN</Label>
              <ToggleGroup
                type="single"
                value={pinMode}
                onValueChange={(v) => v && setPinMode(v as "auto" | "manual")}
                className="justify-start"
              >
                <ToggleGroupItem value="auto" className="px-3">Otomatis</ToggleGroupItem>
                <ToggleGroupItem value="manual" className="px-3">Pilih sendiri</ToggleGroupItem>
              </ToggleGroup>

              {pinMode === "auto" ? (
                <div className="flex items-center gap-2">
                  <Input value={autoPin} readOnly className="font-mono tracking-widest" />
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    onClick={() => setAutoPin(randomPin())}
                    aria-label="Buat ulang kode"
                    title="Buat ulang kode"
                  >
                    <RefreshCw className="w-4 h-4" />
                  </Button>
                </div>
              ) : (
                <Input
                  inputMode="numeric"
                  value={manualPin}
                  onChange={(e) => setManualPin(e.target.value.replace(/\D/g, "").slice(0, 7))}
                  placeholder="7 digit, mis. 2306794"
                  className="font-mono tracking-widest"
                />
              )}
              {!pinValid && (
                <p className="text-xs text-muted-foreground">PIN harus tepat 7 digit angka (lock WiFi).</p>
              )}
            </div>

            <div className="grid grid-cols-2 gap-3">
              <DateTimeField label="Mulai" date={startDate} time={startTime} onDate={setStartDate} onTime={setStartTime} />
              <DateTimeField label="Berakhir" date={endDate} time={endTime} onDate={setEndDate} onTime={setEndTime} />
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
          ) : activeCodes.length === 0 ? (
            <p className="py-8 text-center text-sm text-muted-foreground">Belum ada kode aktif di lock ini.</p>
          ) : (
            <ul className="space-y-2">
              {activeCodes.map((c) => {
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
          {expiredCount > 0 && (
            <p className="mt-3 text-xs text-muted-foreground">
              {expiredCount} kode kedaluwarsa disembunyikan — sudah otomatis nonaktif di lock.
            </p>
          )}
        </Card>
      </div>
    </div>
  );
}
