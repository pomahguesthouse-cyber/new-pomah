import { SupabaseClient } from "@supabase/supabase-js";
import { readStaffPropertyProfile } from "@/admin/lib/staff-property";
import { guestNameSafeForThreadDisplay } from "@/ai/state-machine/booking-summary-text";
import { isOnsitePaymentMethod, requiresFullPayment } from "@/lib/deposit-policy";
import { buildOnsiteInvoicePaymentLines, formatGuestRupiah, ONSITE_GUEST_PAYMENT_LINE, ONSITE_STATUS_LABEL } from "@/lib/guest-payment-copy";
import { fmtDateID } from "@/lib/date";
import { formatTransferAccountLine, resolveBotTransferAccount, type PropertyPaymentFields } from "@/lib/payment-account";
import { findNotificationThreadId } from "./notification-thread-resolver";
import {
  CHANNEL_UNAVAILABLE_ERROR,
  guestWhatsAppAvailable,
  sendGuestWhatsApp,
} from "./guest-whatsapp.service";
import { toMetaRecipient } from "./whatsapp-meta.service";

/** Teks status pembayaran di pesan invoice. Bayar di tempat: tanpa batas waktu & tanpa info transfer wajib. */
export function buildInvoicePaymentLines(opts: {
  paymentStatus: string;
  paidAmount: number;
  totalAmount: number;
  nights: number;
  expiresAt?: string | null;
  bankDetails?: string;
  paymentMethod?: string | null;
}): string {
  if (opts.paymentStatus !== "paid" && isOnsitePaymentMethod(opts.paymentMethod)) {
    if (opts.paymentStatus === "partial" && opts.paidAmount > 0) {
      const remainingAmount = Math.max(0, opts.totalAmount - opts.paidAmount);
      return (
        `• Status Pembayaran: ${ONSITE_STATUS_LABEL}\n` +
        `• DP Dibayar: Rp ${opts.paidAmount.toLocaleString("id-ID")}\n` +
        `• Sisa saat check-in: ${formatGuestRupiah(remainingAmount)}\n` +
        `• ${ONSITE_GUEST_PAYMENT_LINE}\n` +
        `• Total: ${formatGuestRupiah(opts.totalAmount)}`
      );
    }
    return buildOnsiteInvoicePaymentLines(opts.totalAmount);
  }
  const isDP = opts.paymentStatus === "partial" && opts.paidAmount > 0;
  const remainingAmount = Math.max(0, opts.totalAmount - opts.paidAmount);
  if (isDP) {
    return (
      `• Status Pembayaran: SUDAH DP 🔄\n` +
      `• DP Dibayar: Rp ${opts.paidAmount.toLocaleString("id-ID")}\n` +
      `• Sisa Pelunasan: Rp ${remainingAmount.toLocaleString("id-ID")}` +
      (opts.bankDetails ?? "")
    );
  }
  if (opts.paymentStatus === "paid") return `• Status Pembayaran: LUNAS ✅`;
  const deadlineText = opts.expiresAt
    ? `\n⏰ Batas waktu pembayaran: 1 jam sejak booking dibuat (${new Date(opts.expiresAt).toLocaleString("id-ID", {
        timeZone: "Asia/Jakarta",
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      })} WIB). Booking otomatis dibatalkan jika belum dibayar.`
    : "";
  const fullLine = requiresFullPayment(opts.nights)
    ? `\n• Jumlah yang harus dibayar: Rp ${Math.max(0, opts.totalAmount).toLocaleString("id-ID")} (lunas via transfer, tanpa DP — atau bisa bayar di tempat saat check-in)`
    : "";
  return `• Status Pembayaran: Menunggu pembayaran ⏳` + fullLine + deadlineText + (opts.bankDetails ?? "");
}

export async function resolveOrCreateNotificationThread({
  supabase,
  phone,
  displayName,
  guestId,
  provider,
}: {
  supabase: SupabaseClient;
  phone: string;
  displayName: string;
  guestId?: string | null;
  /** Set `meta` hanya saat thread baru dibuat untuk kiriman Meta. */
  provider?: "meta" | null;
}): Promise<string | null> {
  // Jangan timpa nama profil WhatsApp dengan hasil parser yang masih
  // berisi label template ("lengkap tamu HUSNI HARIS").
  const safeName = guestNameSafeForThreadDisplay(displayName);
  const existingId = await findNotificationThreadId(supabase, phone);
  if (existingId) {
    const patch: Record<string, unknown> = {};
    if (safeName) patch.display_name = safeName;
    if (guestId) patch.guest_id = guestId;
    if (Object.keys(patch).length > 0) {
      await (supabase as any).from("whatsapp_threads").update(patch).eq("id", existingId);
    }
    return existingId;
  }

  const { data: newThread, error } = await (supabase as any)
    .from("whatsapp_threads")
    .insert({
      phone,
      canonical_phone: phone,
      display_name: safeName,
      ...(guestId ? { guest_id: guestId } : {}),
      status: "open",
      unread_count: 0,
      ...(provider === "meta" ? { provider: "meta" } : {}),
    })
    .select("id")
    .single();

  if (error) {
    console.warn("[InvoiceNotification] create thread failed:", error.message);
    return null;
  }
  return newThread?.id ?? null;
}

export interface InvoiceResult {
  ok: boolean;
  error: string | null;
  /** Public confirmation-page URL where the guest can view/download the invoice. */
  pdf_url: string | null;
  wa_sent: boolean;
}

/**
 * Notify the guest about their invoice via WhatsApp using a LINK approach.
 *
 * Why a link instead of a server-rendered PDF attachment:
 * the app runs on Cloudflare Workers, where `@react-pdf/renderer`'s
 * `renderToBuffer` is unreliable — it can throw or produce a Supabase Storage
 * object that never persists (surfacing later as a 404). When that URL was
 * handed to WhatsApp gateway as an attachment, WhatsApp gateway rejected the whole request and the
 * guest received NOTHING. Instead we send the public confirmation page
 * (`/book/confirmation/{id}`), which renders and downloads the invoice
 * client-side (browser react-pdf) and always works.
 *
 * - WhatsApp goes out through the guest helper on Meta Cloud API.
 *   `wpp_token` is not required.
 * - `skipWhatsApp` keeps the `invoices` record in sync (e.g. after a payment
 *   update) without re-messaging the guest.
 */
export async function generateAndSendInvoiceNotification({
  supabase,
  bookingId,
  origin,
  skipWhatsApp = false,
  force = false,
}: {
  supabase: SupabaseClient;
  bookingId: string;
  origin?: string;
  /** Set true to refresh the invoice record without re-sending WhatsApp. */
  skipWhatsApp?: boolean;
  /** Set true to bypass the "sudah pernah dikirim" idempotency guard (manager explicit resend). */
  force?: boolean;
}): Promise<InvoiceResult> {

  try {
    // ── 1. Fetch booking, guest, and property ───────────────────────────
    const { data: booking, error: bErr } = await supabase
      .from("bookings")
      .select(
        `
        id,
        reference_code,
        check_in,
        check_out,
        total_amount,
        payment_status,
        paid_amount,
        expires_at,
        payment_method,
        guests (
          id,
          full_name,
          phone,
          email
        ),
        properties (
          name,
          phone,
          whatsapp_number,
          public_domain,
          payment_bank_name,
          payment_account_number,
          payment_account_holder
        )
      `,
      )
      .eq("id", bookingId)
      .single();

    if (bErr || !booking) {
      return {
        ok: false,
        error: `Failed to fetch booking: ${bErr?.message ?? "Not found"}`,
        pdf_url: null,
        wa_sent: false,
      };
    }

    const guest = booking.guests as any;
    const property = (booking.properties ?? await readStaffPropertyProfile(supabase)) as any;

    if (!skipWhatsApp && !guest?.phone) {
      return { ok: false, error: "Guest has no phone number, cannot send notification", pdf_url: null, wa_sent: false };
    }

    // ── 2. Resolve the room type name (for the message summary) ─────────
    const { data: bookingRooms, error: brErr } = await supabase
      .from("booking_rooms")
      .select(`extra_bed_count, extra_bed_rate, room_types(name)`)
      .eq("booking_id", bookingId);

    if (brErr) {
      console.warn("[InvoiceNotification] Error fetching booking rooms:", brErr);
    }
    const roomCounts = new Map<string, number>();
    let totalExtraBed = 0;
    let extraBedSubtotal = 0;
    const ciMs = Date.parse(`${String((booking as any).check_in)}T00:00:00Z`);
    const coMs = Date.parse(`${String((booking as any).check_out)}T00:00:00Z`);
    const nightsForCalc = Math.max(
      1,
      Number.isFinite(ciMs) && Number.isFinite(coMs)
        ? Math.round((coMs - ciMs) / 86_400_000)
        : 1,
    );
    for (const br of ((bookingRooms as any[]) ?? [])) {
      const name = br?.room_types?.name ?? "Kamar";
      roomCounts.set(name, (roomCounts.get(name) ?? 0) + 1);
      const ebCount = Number(br?.extra_bed_count ?? 0);
      const ebRate = Number(br?.extra_bed_rate ?? 0);
      totalExtraBed += ebCount;
      extraBedSubtotal += ebCount * ebRate * nightsForCalc;
    }
    const roomTypeName = roomCounts.size
      ? Array.from(roomCounts.entries()).map(([name, count]) => `${name} × ${count} kamar`).join(", ")
      : "Kamar";
    const extraBedLine =
      totalExtraBed > 0
        ? `\n• Extra Bed: ${totalExtraBed} × ${nightsForCalc} malam — Rp ${extraBedSubtotal.toLocaleString("id-ID")}`
        : "";

    // ── 3. Build the public invoice (confirmation page) link ────────────
    const rawDomain = property?.public_domain ?? origin ?? null;
    const propertyWebsite = rawDomain ? (rawDomain.startsWith("http") ? rawDomain : `https://${rawDomain}`) : null;
    const cleanDomain = (propertyWebsite ?? "https://pomahguesthouse.com").replace(/\/+$/, "");
    // Use the human-friendly booking code in the URL when available.
    const invoiceRef = booking.reference_code ?? bookingId;
    const invoiceUrl = `${cleanDomain}/book/confirmation/${encodeURIComponent(invoiceRef)}`;
    const propertyName = property?.name || "Pomah Guesthouse";

    // ── 4. Upsert invoices record (keeps admin/reporting in sync) ───────
    const invoiceNumber = `INV-${booking.reference_code ?? booking.id.slice(0, 8)}`;
    const now = new Date().toISOString();
    const { error: invoiceErr } = await (supabase as any).from("invoices").upsert(
      {
        booking_id: bookingId,
        invoice_number: invoiceNumber,
        pdf_url: invoiceUrl,
        payment_status_snapshot: booking.payment_status ?? "unpaid",
        issued_at: now,
        regenerated_at: now,
      },
      { onConflict: "booking_id" },
    );
    if (invoiceErr) {
      return {
        ok: false,
        error: `Failed to upsert invoice: ${invoiceErr.message}`,
        pdf_url: invoiceUrl,
        wa_sent: false,
      };
    }

    // ── 5. WhatsApp send (optional, skipped gracefully) ─────────────────
    let waSent = false;

    if (skipWhatsApp) {
      return { ok: true, error: null, pdf_url: invoiceUrl, wa_sent: false };
    }

    const cleanedPhone = toMetaRecipient(String(guest.phone ?? ""));
    if (!/^\d{8,15}$/.test(cleanedPhone)) {
      return {
        ok: false,
        error: `Nomor tidak valid: ${guest.phone}`,
        pdf_url: invoiceUrl,
        wa_sent: false,
      };
    }

    const totalFormatted = `Rp ${Number(booking.total_amount ?? 0).toLocaleString("id-ID")}`;
    const paidAmount = Number((booking as any).paid_amount ?? 0);
    const paymentStatus: string = (booking as any).payment_status ?? "unpaid";
    const account = resolveBotTransferAccount(property as PropertyPaymentFields);
    const bankDetails = `\n\nTransfer Pembayaran:\n🏦 Bank: ${account.bankName}\n💳 No. Rekening: ${account.accountNumber}\n👤 Atas Nama: ${account.accountHolder}`;
    const stayNights =
      Number.isFinite(ciMs) && Number.isFinite(coMs) ? Math.round((coMs - ciMs) / 86_400_000) : 1;
    const paymentLines = buildInvoicePaymentLines({
      paymentStatus,
      paidAmount,
      totalAmount: Number(booking.total_amount ?? 0),
      nights: stayNights,
      expiresAt: (booking as any).expires_at as string | null | undefined,
      bankDetails,
      paymentMethod: (booking as any).payment_method as string | null | undefined,
    });

    const messageBody = `Halo ${guest.full_name},

Terima kasih telah memesan kamar di ${propertyName}. Reservasi Anda telah berhasil dibuat.

Berikut ringkasan pemesanan Anda:
• Kode Booking: ${booking.reference_code ?? booking.id.slice(0, 8)}
• Tipe Kamar: ${roomTypeName}${extraBedLine}
• Check-in: ${fmtDateID(booking.check_in)}
• Check-out: ${fmtDateID(booking.check_out)}
• Total: ${totalFormatted}
${paymentLines}

Untuk melihat dan mengunduh invoice resmi serta memantau status pembayaran, silakan buka tautan berikut:
${invoiceUrl}

Terima kasih.`;

    if (!guestWhatsAppAvailable()) {
      console.warn(`[InvoiceNotification] ${CHANNEL_UNAVAILABLE_ERROR}`);
      return { ok: false, error: CHANNEL_UNAVAILABLE_ERROR, pdf_url: invoiceUrl, wa_sent: false };
    }

    // ── Atomic claim ────────────────────────────────────────────────────
    // Idempotency key = invoices.booking_id. Set wa_sent_at HANYA jika
    // masih NULL. Kalau worker/retry lain sudah klaim (baris terupdate <1),
    // skip WhatsApp gateway total supaya tamu tidak menerima invoice WhatsApp dobel
    // dari payment-webhook retry, manual resend, atau cron yang tumpang
    // tindih.
    const claimAt = new Date().toISOString();
    let claimWon = false;
    if (force) {
      // Manager explicit resend — bypass idempotency, always send.
      const { error: forceErr } = await (supabase as any)
        .from("invoices")
        .update({ wa_sent_at: claimAt })
        .eq("booking_id", bookingId);
      if (forceErr) {
        console.warn(`[InvoiceNotification] Force claim failed: ${forceErr.message}`);
      }
      claimWon = true;
    } else {
      const { data: claimed, error: claimErr } = await (supabase as any)
        .from("invoices")
        .update({ wa_sent_at: claimAt })
        .eq("booking_id", bookingId)
        .is("wa_sent_at", null)
        .select("id");
      if (claimErr) {
        console.warn(`[InvoiceNotification] Atomic claim failed: ${claimErr.message}`);
      }
      claimWon = Array.isArray(claimed) && claimed.length > 0;
    }
    if (!claimWon) {
      console.info(`[InvoiceNotification] Skip — invoice WA sudah dikirim untuk booking ${bookingId.slice(0, 8)}`);
      return { ok: true, error: null, pdf_url: invoiceUrl, wa_sent: false };
    }


    console.log(`[InvoiceNotification] Sending invoice link via WhatsApp to ${cleanedPhone}…`);
    const sendResult = await sendGuestWhatsApp(cleanedPhone, messageBody, {
      invoiceTemplate: {
        guestName: String(guest.full_name ?? "Tamu"),
        bookingCode: String(booking.reference_code ?? booking.id.slice(0, 8)),
        total: totalFormatted,
        invoiceUrl,
      },
    });
    const sent = sendResult.ok;
    const sendErr = sendResult.error;

    if (sent) {
      waSent = true;
      // wa_sent_at sudah di-set saat claim — tidak perlu update lagi.

      // Log to WhatsApp thread
      const threadId = await resolveOrCreateNotificationThread({
        supabase,
        phone: cleanedPhone,
        displayName: guest.full_name,
        guestId: guest.id,
        provider: sendResult.channel === "meta" ? "meta" : null,
      });

      if (threadId) {
        await supabase.from("whatsapp_messages").insert({
          thread_id: threadId,
          direction: "out",
          from_me: true,
          body: messageBody,
          // Tag metadata pipeline-standar supaya invoice muncul di
          // /admin/routing-debug (sebelumnya invoice tidak terlacak karena
          // hanya menulis `agent: "System"` yang tidak dibaca aggregator).
          metadata: {
            agent: "System",
            is_automated: true,
            invoice_url: invoiceUrl,
            intent: "invoice_send",
            agent_key: "finance",
            tools_used: ["invoice-notification"],
            routing_confidence: 1,
            fast_path: true,
            pipeline: "invoice_notification",
          },
        });
        await supabase
          .from("whatsapp_threads")
          .update({
            last_message_preview: messageBody.slice(0, 100),
            last_message_at: new Date().toISOString(),
          })
          .eq("id", threadId);
      }
    } else {
      console.warn(`[InvoiceNotification] WhatsApp send failed: ${sendErr}`);
      // Release claim — kirim gagal, biarkan retry berikutnya mencoba lagi.
      try {
        await (supabase as any)
          .from("invoices")
          .update({ wa_sent_at: null })
          .eq("booking_id", bookingId)
          .eq("wa_sent_at", claimAt);
      } catch {
        /* non-fatal */
      }
      return { ok: false, error: sendErr ?? "WhatsApp send failed", pdf_url: invoiceUrl, wa_sent: false };
    }

    return { ok: true, error: null, pdf_url: invoiceUrl, wa_sent: waSent };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    console.error("[InvoiceNotification] Unexpected error:", err);
    return { ok: false, error: errMsg, pdf_url: null, wa_sent: false };
  }
}

/**
 * Send a lightweight WhatsApp summary to the guest whenever extra bed
 * configuration changes on an existing booking (via Edit Booking Dialog or
 * the `set_extra_bed` manager tool). Unlike the full invoice notifier, this
 * does NOT touch the `invoices.wa_sent_at` claim, so it can fire multiple
 * times across the booking lifecycle.
 */
export async function sendExtraBedUpdateSummary({
  supabase,
  bookingId,
  changedBy,
}: {
  supabase: SupabaseClient;
  bookingId: string;
  changedBy?: string;
}): Promise<{ ok: boolean; wa_sent: boolean; error: string | null }> {
  try {
    const { data: booking, error: bErr } = await supabase
      .from("bookings")
      .select(
        `
        id, reference_code, check_in, check_out, total_amount,
        payment_status, paid_amount,
        guests ( id, full_name, phone ),
        properties ( name, public_domain )
        `,
      )
      .eq("id", bookingId)
      .single();
    if (bErr || !booking) {
      return { ok: false, wa_sent: false, error: bErr?.message ?? "Booking not found" };
    }
    const guest = (booking as any).guests;
    const property = (booking as any).properties ?? await readStaffPropertyProfile(supabase);
    if (!guest?.phone) {
      return { ok: false, wa_sent: false, error: "Guest tanpa nomor HP" };
    }
    const { data: brs } = await supabase
      .from("booking_rooms")
      .select("nightly_rate, extra_bed_count, extra_bed_rate, room_types(name)")
      .eq("booking_id", bookingId);

    const ciMs = Date.parse(`${String((booking as any).check_in)}T00:00:00Z`);
    const coMs = Date.parse(`${String((booking as any).check_out)}T00:00:00Z`);
    const nights = Math.max(
      1,
      Number.isFinite(ciMs) && Number.isFinite(coMs)
        ? Math.round((coMs - ciMs) / 86_400_000)
        : 1,
    );

    let totalExtraBed = 0;
    let extraBedSubtotal = 0;
    const perTypeLines: string[] = [];
    for (const br of ((brs as any[]) ?? [])) {
      const ebCount = Number(br?.extra_bed_count ?? 0);
      const ebRate = Number(br?.extra_bed_rate ?? 0);
      if (ebCount > 0) {
        totalExtraBed += ebCount;
        const sub = ebCount * ebRate * nights;
        extraBedSubtotal += sub;
        const tname = br?.room_types?.name ?? "Kamar";
        perTypeLines.push(
          `  - ${tname}: ${ebCount} × Rp ${ebRate.toLocaleString("id-ID")} × ${nights} malam = Rp ${sub.toLocaleString("id-ID")}`,
        );
      }
    }

    const total = Number((booking as any).total_amount ?? 0);
    const paid = Number((booking as any).paid_amount ?? 0);
    const outstanding = Math.max(0, total - paid);
    const ref = (booking as any).reference_code ?? bookingId.slice(0, 8);

    const summary =
      totalExtraBed > 0
        ? `Extra Bed: ${totalExtraBed} unit — subtotal Rp ${extraBedSubtotal.toLocaleString("id-ID")}\n` +
          perTypeLines.join("\n")
        : "Extra Bed: sudah dihapus (0 unit).";

    const messageBody = `Halo ${guest.full_name},

Ringkasan booking ${ref} telah diperbarui${changedBy ? ` oleh ${changedBy}` : ""}:

${summary}

• Total Baru: Rp ${total.toLocaleString("id-ID")}
• Sudah Dibayar: Rp ${paid.toLocaleString("id-ID")}
• Sisa: Rp ${outstanding.toLocaleString("id-ID")}

Terima kasih.`;

    const cleanedPhone = toMetaRecipient(String(guest.phone ?? ""));
    if (!/^\d{8,15}$/.test(cleanedPhone)) {
      return { ok: false, wa_sent: false, error: `Nomor tidak valid: ${guest.phone}` };
    }

    const sendResult = await sendGuestWhatsApp(cleanedPhone, messageBody);
    const sent = sendResult.ok;
    const sendErr = sendResult.error;

    if (sent) {
      try {
        const threadId = await resolveOrCreateNotificationThread({
          supabase,
          phone: cleanedPhone,
          displayName: guest.full_name,
          guestId: guest.id,
          provider: sendResult.channel === "meta" ? "meta" : null,
        });
        if (threadId) {
          await supabase.from("whatsapp_messages").insert({
            thread_id: threadId,
            direction: "out",
            from_me: true,
            body: messageBody,
            metadata: {
              agent: "System",
              is_automated: true,
              intent: "extra_bed_update",
              agent_key: "finance",
              tools_used: ["extra-bed-update-summary"],
              pipeline: "extra_bed_update",
            },
          });
          await supabase
            .from("whatsapp_threads")
            .update({
              last_message_preview: messageBody.slice(0, 100),
              last_message_at: new Date().toISOString(),
            })
            .eq("id", threadId);
        }
      } catch (logErr) {
        console.warn("[ExtraBedUpdate] thread log failed:", logErr);
      }
      return { ok: true, wa_sent: true, error: null };
    }
    return { ok: false, wa_sent: false, error: sendErr ?? "WhatsApp send failed" };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    console.error("[ExtraBedUpdate] Unexpected error:", err);
    return { ok: false, wa_sent: false, error: msg };
  }
}
