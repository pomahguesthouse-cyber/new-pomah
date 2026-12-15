import { canReserveRooms, getAvailableRoomCount, roomAvailabilityLabel } from "@/lib/public-room-availability";
import { Suspense, useEffect, useMemo, useState, useRef } from "react";
import { FULL_PAYMENT_POLICY_TEXT, requiresFullPayment } from "@/lib/deposit-policy";
import { createFileRoute, useNavigate } from "@tanstack/react-router";
import { useQuery } from "@tanstack/react-query";
import { useServerFn } from "@tanstack/react-start";
import { toast } from "sonner";
import { getPublicSiteData, submitCartBooking, checkRoomTypeAvailability } from "@/public/functions/public.functions";
import { PomahNav, PomahFooter, HeroSlider, type Pb } from "@/public/components/public-shell";
import { mergeHomepageConfig } from "@/admin/modules/homepage/homepage.config";
import { canonicalHeadTags, resolveBookH1 } from "@/public/lib/public-seo";
import { kamarMandiLabel, kamarTidurLabel } from "@/lib/room-layout";
import { buildStorageImageUrl, heroPreloadLinks } from "@/lib/storage-image";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NumericInput } from "@/components/ui/numeric-input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import {
  Carousel,
  CarouselContent,
  CarouselItem,
  CarouselNext,
  CarouselPrevious,
} from "@/components/ui/carousel";
import { DateRangePickerID } from "@/public/components/lazy-public-widgets";
import { 
  Users, 
  CalendarDays, 
  Search, 
  AirVent, 
  Wifi, 
  Bath, 
  Coffee, 
  MapPin, 
  MessageCircle, 
  Clock,
  ShieldCheck,
  BedDouble,
  CheckCircle2,
  Plus,
  Minus,
  Trash2
} from "lucide-react";

/** Optional prefill carried from a room's dedicated booking page. */
type BookSearch = { room?: string; checkIn?: string; checkOut?: string; adults?: number };

export const Route = createFileRoute("/book/")({
  validateSearch: (s: Record<string, unknown>): BookSearch => {
    const out: BookSearch = {};
    if (typeof s.room === "string") out.room = s.room;
    if (typeof s.checkIn === "string") out.checkIn = s.checkIn;
    if (typeof s.checkOut === "string") out.checkOut = s.checkOut;
    if (s.adults != null && !Number.isNaN(Number(s.adults))) out.adults = Number(s.adults);
    return out;
  },
  loader: async () => {
    const { getPublicSiteData } = await import("@/public/functions/public.functions");
    return getPublicSiteData();
  },
  head: ({ loaderData }: any) => {
    const bookingSeo = mergeHomepageConfig(
      (loaderData?.property as { homepage_config?: unknown } | undefined)?.homepage_config,
    ).bookingSeo;
    const title = bookingSeo.metaTitle || "Booking Kamar | Pomah Guesthouse Semarang";
    const desc =
      bookingSeo.metaDescription ||
      "Booking kamar di Pomah Guesthouse Semarang secara langsung. Proses mudah, tanpa perantara, dan konfirmasi instan via WhatsApp.";
    const canonical = canonicalHeadTags("/book");
    const heroUrl = mergeHomepageConfig(
      (loaderData?.property as { homepage_config?: unknown } | undefined)?.homepage_config,
    ).bookingHero.slides?.[0]?.imageUrl;
    return {
      meta: [
        { title },
        { name: "description", content: desc },
        { property: "og:title", content: title },
        { property: "og:description", content: desc },
        ...canonical.meta,
        ...(bookingSeo.ogImageUrl ? [{ property: "og:image", content: bookingSeo.ogImageUrl }] : []),
      ],
      links: [...canonical.links, ...heroPreloadLinks(heroUrl)],
    };
  },
  component: BookPage,
});

type CartItem = {
  roomTypeId: string;
  quantity: number;
  extraBeds: number;
};

function isoAddDays(iso: string, n: number): string {
  const d = new Date(`${iso}T00:00:00`);
  d.setDate(d.getDate() + n);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

function BookPage() {
  const loaderData = Route.useLoaderData();
  const navigate = useNavigate();
  const search = Route.useSearch();
  const fn = useServerFn(getPublicSiteData);
  const submit = useServerFn(submitCartBooking);
  const { data } = useQuery({
    queryKey: ["public-site"],
    queryFn: () => fn(),
    initialData: loaderData,
  });
  const rooms = useMemo(() => data?.roomTypes ?? [], [data]);

  const today = new Date().toISOString().slice(0, 10);
  const tomorrowDate = new Date(Date.now() + 86400000);
  const tomorrow = tomorrowDate.toISOString().slice(0, 10);

  const pb: Pb = { isBuilder: false, sel: null, onSelect: () => {} };
  const propertyName = data?.property?.name || "Pomah Guesthouse";
  const logoUrl = data?.property?.logo_url ?? null;
  const whatsappNumber = String(data?.property?.whatsapp_number || "6285190986169").replace(/\D/g, "");
  const cfg = mergeHomepageConfig((data?.property as any)?.homepage_config);

  const [form, setForm] = useState({
    fullName: "",
    email: "",
    phone: "",
    checkIn: search.checkIn ?? today,
    checkOut: search.checkOut ?? tomorrow,
    adults: search.adults ?? 2,
    children: 0,
    specialRequests: "",
  });
  const [cartItems, setCartItems] = useState<CartItem[]>([]);
  const [pending, setPending] = useState(false);

  // Calculations for summary
  const availFn = useServerFn(checkRoomTypeAvailability);
  const { data: availData } = useQuery({
    queryKey: ["availability", form.checkIn, form.checkOut],
    queryFn: () => availFn({ data: { checkIn: form.checkIn, checkOut: form.checkOut } }),
    enabled: !!form.checkIn && !!form.checkOut && form.checkIn < form.checkOut,
    staleTime: 60 * 1000,
  });

  const availableCountFor = (id: string) => getAvailableRoomCount(availData, id);
  const hasAvailabilityConflict = cartItems.some(
    (item) => !canReserveRooms(availableCountFor(item.roomTypeId), item.quantity),
  );

  // Wait for real stock before prefilling a room from the URL.
  const prefilledRoom = useRef<string | null>(null);
  useEffect(() => {
    if (!search.room || !availData || prefilledRoom.current === search.room) return;
    const match = rooms.find((r: any) => r.slug === search.room || r.id === search.room);
    if (!match || !canReserveRooms(getAvailableRoomCount(availData, match.id))) return;
    prefilledRoom.current = search.room;
    setCartItems((current) => current.length ? current : [{ roomTypeId: match.id, quantity: 1, extraBeds: 0 }]);
  }, [search.room, rooms, availData]);

  const displayRooms = useMemo(() => {
    const resolvedRates = availData?.rates ?? null;
    if (!resolvedRates) return rooms;
    return rooms.map((rt: any) => {
      const rateInfo = resolvedRates[rt.id];
      if (rateInfo) {
        return {
          ...rt,
          base_rate: rateInfo.base_rate,
          extrabed_rate: rateInfo.extrabed_rate,
        };
      }
      return rt;
    });
  }, [rooms, availData?.rates]);

  const nights = useMemo(() => {
    const d1 = new Date(form.checkIn).getTime();
    const d2 = new Date(form.checkOut).getTime();
    const diff = (d2 - d1) / 86400000;
    return diff > 0 ? Math.round(diff) : 0;
  }, [form.checkIn, form.checkOut]);

  const grandTotal = useMemo(() => {
    if (nights <= 0) return 0;
    let total = 0;
    cartItems.forEach(item => {
      const room = displayRooms.find((r: any) => r.id === item.roomTypeId);
      if (room) {
        total += Number(room.base_rate) * nights * item.quantity;
        if (item.extraBeds > 0) {
          total += Number(room.extrabed_rate || 0) * nights * item.extraBeds;
        }
      }
    });
    return total;
  }, [cartItems, nights, displayRooms]);

  const handleAddToCart = (roomTypeId: string) => {
    const limit = availableCountFor(roomTypeId);
    if (!canReserveRooms(limit)) return;
    setCartItems(prev => {
      const existing = prev.find(item => item.roomTypeId === roomTypeId);
      if (existing) {
        if (canReserveRooms(limit, existing.quantity + 1)) {
           return prev.map(item => item.roomTypeId === roomTypeId ? { ...item, quantity: item.quantity + 1 } : item);
        }
        return prev;
      } else {
        return [...prev, { roomTypeId, quantity: 1, extraBeds: 0 }];
      }
    });
  };

  const updateCartItem = (roomTypeId: string, updates: Partial<CartItem>) => {
    setCartItems(prev => prev.map(item => {
      if (item.roomTypeId !== roomTypeId) return item;
      const quantity = updates.quantity ?? item.quantity;
      if (quantity > item.quantity && !canReserveRooms(availableCountFor(roomTypeId), quantity)) return item;
      const room = displayRooms.find((r: any) => r.id === roomTypeId);
      return { ...item, ...updates, extraBeds: Math.min(updates.extraBeds ?? item.extraBeds, (room?.extrabed_capacity ?? 0) * quantity) };
    }));
  };

  const removeFromCart = (roomTypeId: string) => {
    setCartItems(prev => prev.filter(item => item.roomTypeId !== roomTypeId));
  };

  const roomListRef = useRef<HTMLDivElement>(null);

  const handleSearchClick = () => {
    roomListRef.current?.scrollIntoView({ behavior: 'smooth' });
  };

  const onSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (cartItems.length === 0) return toast.error("Silakan pilih minimal satu kamar terlebih dahulu");
    if (nights <= 0) return toast.error("Check-out harus setelah check-in");
    if (hasAvailabilityConflict) return toast.error("Kamar tidak tersedia dalam jumlah yang dipilih. Periksa kembali pilihan kamar.");
    
    setPending(true);
    try {
      const res = await submit({ 
        data: {
          ...form,
          cart: cartItems
        }
      });
      toast.success("Booking berhasil dibuat");
      navigate({ to: "/book/confirmation/$id", params: { id: res.reference_code ?? res.id }, search: {} });
    } catch (err) {
      toast.error((err as Error).message);
    } finally {
      setPending(false);
    }
  };

  // Helper for formatting date
  const formatDate = (dateStr: string) => {
    if (!dateStr) return "-";
    const date = new Date(dateStr);
    return date.toLocaleDateString('id-ID', { day: 'numeric', month: 'long', year: 'numeric' });
  };

  return (
    <div className="min-h-screen bg-[#F9F9F7] text-stone-900 font-sans">
      <PomahNav name={propertyName} logo={logoUrl} header={cfg.header} pb={pb} />

      {/* Hero Section */}
      <HeroSlider
        hero={cfg.bookingHero}
        fallbackTitle="Pesan kamar dengan mudah"
        h1Text={resolveBookH1(cfg.bookingSeo?.h1, cfg.bookingHero.slides?.[0]?.heading)}
      />
      
      <section className="relative -mt-12 mb-12 z-20">
        <div className="mx-auto max-w-[1440px] px-6">

          {/* Search Bar — 1 kolom vertikal */}
          <div className="mt-10 bg-white rounded-2xl p-4 sm:p-5 shadow-xl flex flex-col gap-3 w-full max-w-md mx-auto">
            <Suspense fallback={<div className="h-14 w-full rounded-xl border border-stone-200 bg-white" />}>
            <DateRangePickerID
              checkIn={form.checkIn || null}
              checkOut={form.checkOut || null}
              min={today}
              onChange={({ checkIn: ci, checkOut: co }: { checkIn: string; checkOut: string }) => setForm({ ...form, checkIn: ci, checkOut: co })}
              trigger={
                <button
                  type="button"
                  className="w-full flex items-center gap-3 rounded-xl border border-stone-200 bg-white px-4 py-3 text-left hover:border-[#364935] transition"
                >
                  <CalendarDays className="w-5 h-5 text-stone-400 shrink-0" />
                  <div className="min-w-0 flex flex-col">
                    <span className="text-[11px] font-semibold text-stone-500 uppercase tracking-wide">Check-in</span>
                    <span className="text-sm font-semibold text-stone-800 truncate">{formatDate(form.checkIn)}</span>
                  </div>
                </button>
              }
            />

            <DateRangePickerID
              checkIn={form.checkIn || null}
              checkOut={form.checkOut || null}
              min={form.checkIn ? isoAddDays(form.checkIn, 1) : today}
              onChange={({ checkIn: ci, checkOut: co }: { checkIn: string; checkOut: string }) => setForm({ ...form, checkIn: ci, checkOut: co })}
              trigger={
                <button
                  type="button"
                  className="w-full flex items-center gap-3 rounded-xl border border-stone-200 bg-white px-4 py-3 text-left hover:border-[#364935] transition"
                >
                  <CalendarDays className="w-5 h-5 text-stone-400 shrink-0" />
                  <div className="min-w-0 flex flex-col">
                    <span className="text-[11px] font-semibold text-stone-500 uppercase tracking-wide">Check-out</span>
                    <span className="text-sm font-semibold text-stone-800 truncate">{formatDate(form.checkOut)}</span>
                  </div>
                </button>
              }
            />
            </Suspense>

            <div className="w-full flex items-center gap-3 rounded-xl border border-stone-200 bg-white px-4 py-3">
              <Users className="w-5 h-5 text-stone-400 shrink-0" />
              <div className="min-w-0 flex flex-col w-full">
                <span className="text-[11px] font-semibold text-stone-500 uppercase tracking-wide">Tamu</span>
                <NumericInput
                  min={1}
                  max={50}
                  emptyValue={1}
                  value={form.adults}
                  onValueChange={(adults) => setForm({ ...form, adults })}
                  className="h-auto w-full border-none bg-transparent p-0 text-sm font-semibold text-stone-800 shadow-none outline-none focus-visible:ring-0"
                />
              </div>
            </div>

            <Button
              size="lg"
              onClick={handleSearchClick}
              className="w-full bg-[#364935] hover:bg-[#2A3929] text-white rounded-xl h-12"
            >
              Cek Ketersediaan
            </Button>
          </div>
        </div>
      </section>

      <main className="mx-auto max-w-[1440px] px-6 py-8" ref={roomListRef}>
        <div className="flex flex-col lg:flex-row gap-8 lg:gap-12">
          
          {/* Left Column */}
          <div className="flex-1 space-y-12">
            
            {/* Rooms Section */}
            <section>
              <h2 className="font-serif text-2xl font-semibold mb-2">Pilih kamar yang tersedia</h2>
              <p className="text-stone-500 mb-6">Pilih kamar yang paling cocok untuk kebutuhan Anda.</p>
              
              <Carousel
                opts={{
                  align: "start",
                }}
                className="w-full"
              >
                <CarouselContent className="-ml-6">
                  {displayRooms.map((room: any, index: number) => {
                    const cartItem = cartItems.find(item => item.roomTypeId === room.id);
                    const isInCart = !!cartItem;
                    const availableCount = availableCountFor(room.id);
                    
                    return (
                      <CarouselItem key={room.id} className="pl-6 md:basis-1/2 xl:basis-1/3">
                        <div className={`h-full bg-white rounded-2xl border ${isInCart ? 'border-[#364935] ring-1 ring-[#364935]' : 'border-stone-200'} overflow-hidden shadow-sm flex flex-col transition-all hover:shadow-md relative`}>
                          {index === 1 && (
                             <div className="absolute top-4 left-4 z-10 bg-[#1A3620] text-white text-xs font-medium px-3 py-1.5 rounded-full flex items-center gap-1.5 shadow-sm">
                               <svg className="w-3.5 h-3.5 text-yellow-400 fill-yellow-400" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" strokeWidth="1.5" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" d="M11.48 3.499a.562.562 0 0 1 1.04 0l2.125 5.111a.563.563 0 0 0 .475.345l5.518.442c.499.04.701.663.321.988l-4.204 3.602a.563.563 0 0 0-.182.557l1.285 5.385a.562.562 0 0 1-.84.61l-4.725-2.885a.562.562 0 0 0-.586 0L6.982 20.54a.562.562 0 0 1-.84-.61l1.285-5.386a.562.562 0 0 0-.182-.557l-4.204-3.602a.562.562 0 0 1 .321-.988l5.518-.442a.563.563 0 0 0 .475-.345L11.48 3.5Z" /></svg>
                               Populer
                             </div>
                          )}
                          <div className="absolute top-4 right-4 z-10 bg-white rounded-full p-2 shadow-sm cursor-pointer hover:bg-stone-50">
                            <svg className="w-5 h-5 text-stone-700" fill="none" viewBox="0 0 24 24" strokeWidth="1.5" stroke="currentColor"><path strokeLinecap="round" strokeLinejoin="round" d="M21 8.25c0-2.485-2.099-4.5-4.688-4.5-1.935 0-3.597 1.126-4.312 2.733-.715-1.607-2.377-2.733-4.313-2.733C5.1 3.75 3 5.765 3 8.25c0 7.22 9 12 9 12s9-4.78 9-12Z" /></svg>
                          </div>
                          <div className="aspect-[4/3] bg-stone-100 relative overflow-hidden">
                            {room.hero_image_url ? (
                              <img src={buildStorageImageUrl(room.hero_image_url, { width: 640, quality: 60 })} width={640} height={480} alt={room.name} loading="lazy" decoding="async" className="w-full h-full object-cover" />
                            ) : (
                              <div className="w-full h-full flex items-center justify-center text-stone-300">
                                <BedDouble className="w-12 h-12" />
                              </div>
                            )}
                          </div>
                          <div className="p-5 flex flex-col flex-1">
                            <h3 className="font-serif text-xl font-semibold mb-1 text-[#1A3620]">{room.name}</h3>
                            <p className="text-sm text-stone-500 mb-6 flex items-end gap-1">
                              <span className="font-semibold text-2xl text-[#1A3620]">Rp. {Number(room.base_rate).toLocaleString("id-ID")},-</span>
                              <span className="mb-1 text-xs">/malam</span>
                            </p>
                            
                            <div className="flex justify-between items-start mb-6 flex-1 pt-5 border-t border-stone-100">
                              <div className="flex flex-col items-center gap-2 flex-1 border-r border-stone-100 last:border-r-0 px-1">
                                <AirVent className="w-5 h-5 text-stone-700" strokeWidth={1.5} />
                                <span className="text-[10px] text-stone-500 text-center">AC</span>
                              </div>
                              <div className="flex flex-col items-center gap-2 flex-1 border-r border-stone-100 last:border-r-0 px-1">
                                <Wifi className="w-5 h-5 text-stone-700" strokeWidth={1.5} />
                                <span className="text-[10px] text-stone-500 text-center">Wi-Fi</span>
                              </div>
                              <div className="flex flex-col items-center gap-2 flex-1 border-r border-stone-100 last:border-r-0 px-1">
                                <Bath className="w-5 h-5 text-stone-700" strokeWidth={1.5} />
                                <span className="text-[10px] text-stone-500 text-center">{kamarMandiLabel(room.bathrooms)}</span>
                              </div>
                              <div className="flex flex-col items-center gap-2 flex-1 border-r border-stone-100 last:border-r-0 px-1">
                                <BedDouble className="w-5 h-5 text-stone-700" strokeWidth={1.5} />
                                <span className="text-[10px] text-stone-500 text-center">{kamarTidurLabel(room.bedrooms)}</span>
                              </div>
                              <div className="flex flex-col items-center gap-2 flex-1 px-1">
                                <Users className="w-5 h-5 text-stone-700" strokeWidth={1.5} />
                                <span className="text-[10px] text-stone-500 text-center">{room.capacity} Orang</span>
                              </div>
                            </div>

                            <p role="status" className={`mb-3 text-xs font-medium ${availableCount === 0 ? "text-red-600" : "text-stone-500"}`}>
                              {roomAvailabilityLabel(availableCount)}
                            </p>
                            <div className={`mt-auto flex flex-col justify-end ${room.extrabed_capacity > 0 ? 'min-h-[131px]' : 'min-h-[66px]'}`}>
                              {isInCart ? (
                                 <div className="bg-[#FAF9F7] rounded-xl border border-stone-200 divide-y divide-stone-200">
                                   <div className="flex items-center justify-between p-4">
                                     <div className="flex flex-col">
                                       <span className="text-sm font-semibold text-stone-800">Jumlah Kamar</span>
                                       <span className="text-[10px] text-stone-500">{availableCount === null ? "Mengecek…" : availableCount === 0 ? "Tidak tersedia" : `(Maksimal ${availableCount})`}</span>
                                     </div>
                                     <div className="flex items-center gap-3 bg-white border border-stone-200 rounded-lg p-1">
                                       <Button 
                                         type="button"
                                         variant="ghost" 
                                         size="icon" 
                                         className="h-8 w-8 rounded-md hover:bg-stone-100 text-stone-600"
                                         onClick={() => cartItem.quantity > 1 ? updateCartItem(room.id, { quantity: cartItem.quantity - 1 }) : removeFromCart(room.id)}
                                       >
                                         {cartItem.quantity > 1 ? <Minus className="h-4 w-4" /> : <Trash2 className="h-4 w-4 text-red-500" />}
                                       </Button>
                                       <span className="text-sm font-semibold w-5 text-center text-stone-800">{cartItem.quantity}</span>
                                       <Button 
                                         type="button"
                                         variant="ghost" 
                                         size="icon" 
                                         className="h-8 w-8 rounded-md hover:bg-stone-100 text-stone-600"
                                         disabled={!canReserveRooms(availableCount, cartItem.quantity + 1)}
                                         onClick={() => updateCartItem(room.id, { quantity: cartItem.quantity + 1 })}
                                       >
                                         <Plus className="h-4 w-4" />
                                       </Button>
                                     </div>
                                   </div>
                                   
                                   {(room.extrabed_capacity > 0) && (
                                     <div className="flex items-center justify-between p-4">
                                       <div className="flex flex-col">
                                         <div className="flex items-baseline gap-1">
                                            <span className="text-sm font-semibold text-stone-800">Extrabed</span>
                                            <span className="text-[10px] text-stone-500">(Maksimal {room.extrabed_capacity * cartItem.quantity})</span>
                                         </div>
                                         <span className="text-xs text-stone-500">+Rp{Number(room.extrabed_rate || 0).toLocaleString("id-ID")}</span>
                                       </div>
                                       <div className="flex items-center gap-3 bg-white border border-stone-200 rounded-lg p-1">
                                         <Button 
                                           type="button"
                                           variant="ghost" 
                                           size="icon" 
                                           className="h-8 w-8 rounded-md hover:bg-stone-100 text-stone-600"
                                           disabled={cartItem.extraBeds <= 0}
                                           onClick={() => updateCartItem(room.id, { extraBeds: cartItem.extraBeds - 1 })}
                                         >
                                           <Minus className="h-4 w-4" />
                                         </Button>
                                         <span className="text-sm font-semibold w-5 text-center text-stone-800">{cartItem.extraBeds}</span>
                                         <Button 
                                           type="button"
                                           variant="ghost" 
                                           size="icon" 
                                           className="h-8 w-8 rounded-md hover:bg-stone-100 text-stone-600"
                                           disabled={cartItem.extraBeds >= (room.extrabed_capacity * cartItem.quantity)}
                                           onClick={() => updateCartItem(room.id, { extraBeds: cartItem.extraBeds + 1 })}
                                         >
                                           <Plus className="h-4 w-4" />
                                         </Button>
                                       </div>
                                     </div>
                                   )}
                                 </div>
                              ) : (
                                (() => {
                                  const isUnavailable = !canReserveRooms(availableCount);
                                  return (
                                    <Button
                                      type="button"
                                      variant="outline"
                                      disabled={isUnavailable}
                                      className="w-full rounded-xl border-[#364935] text-[#364935] hover:bg-stone-50 h-12 disabled:opacity-60 disabled:cursor-not-allowed"
                                      onClick={() => handleAddToCart(room.id)}
                                    >
                                      {isUnavailable ? roomAvailabilityLabel(availableCount) : "Tambahkan kamar"}
                                    </Button>
                                  );
                                })()
                              )}
                            </div>
                          </div>
                        </div>
                      </CarouselItem>
                    );
                  })}
                </CarouselContent>
                <CarouselPrevious className="hidden md:flex bg-white/90 backdrop-blur shadow-md hover:bg-white border-stone-200 h-12 w-12 -left-6 z-10" />
                <CarouselNext className="hidden md:flex bg-white/90 backdrop-blur shadow-md hover:bg-white border-stone-200 h-12 w-12 -right-6 z-10" />
              </Carousel>
            </section>

            {/* Form Section */}
            <section>
              <h2 className="font-serif text-2xl font-semibold mb-2">Data pemesan</h2>
              <p className="text-stone-500 mb-6">Lengkapi data di bawah untuk melanjutkan booking.</p>

              <form id="booking-form" onSubmit={onSubmit} className="space-y-6">
                <div className="grid gap-6 md:grid-cols-2">
                  <div className="space-y-2">
                    <Label className="text-sm font-medium text-stone-700">Nama lengkap <span className="text-red-500">*</span></Label>
                    <Input 
                      required 
                      placeholder="Masukkan nama lengkap" 
                      className="rounded-xl border-stone-200"
                      value={form.fullName}
                      onChange={e => setForm({...form, fullName: e.target.value})}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label className="text-sm font-medium text-stone-700">Nomor WhatsApp <span className="text-red-500">*</span></Label>
                    <Input 
                      required 
                      placeholder="08xxxxxxxxxx" 
                      className="rounded-xl border-stone-200"
                      value={form.phone}
                      onChange={e => setForm({...form, phone: e.target.value})}
                    />
                  </div>
                </div>

                <div className="grid gap-6 md:grid-cols-2">
                  <div className="space-y-2">
                    <Label className="text-sm font-medium text-stone-700">Email (opsional)</Label>
                    <Input 
                      type="email" 
                      placeholder="Masukkan email Anda" 
                      className="rounded-xl border-stone-200"
                      value={form.email}
                      onChange={e => setForm({...form, email: e.target.value})}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label className="text-sm font-medium text-stone-700">Check-in <span className="text-red-500">*</span></Label>
                    <Input 
                      type="date" 
                      required 
                      className="rounded-xl border-stone-200"
                      value={form.checkIn}
                      onChange={e => setForm({...form, checkIn: e.target.value})}
                    />
                  </div>
                </div>

                <div className="grid gap-6 md:grid-cols-2">
                  <div className="space-y-2">
                    <Label className="text-sm font-medium text-stone-700">Check-out <span className="text-red-500">*</span></Label>
                    <Input 
                      type="date" 
                      required 
                      className="rounded-xl border-stone-200"
                      value={form.checkOut}
                      onChange={e => setForm({...form, checkOut: e.target.value})}
                    />
                  </div>
                  <div className="space-y-2">
                    <Label className="text-sm font-medium text-stone-700">Jumlah tamu <span className="text-red-500">*</span></Label>
                    <NumericInput
                      min={1}
                      max={50}
                      emptyValue={1}
                      className="rounded-xl border-stone-200"
                      value={form.adults}
                      onValueChange={(adults) => setForm({ ...form, adults })}
                    />
                  </div>
                </div>

                <div className="space-y-2">
                  <Label className="text-sm font-medium text-stone-700">Catatan khusus (opsional)</Label>
                  <Textarea 
                    rows={3} 
                    placeholder="Contoh: Butuh kamar di lantai bawah, early check-in, dll." 
                    className="rounded-xl border-stone-200 resize-none"
                    value={form.specialRequests}
                    onChange={e => setForm({...form, specialRequests: e.target.value})}
                  />
                </div>
              </form>

              {/* Help Box */}
              <div className="mt-8 bg-[#F5F8F5] border border-[#E8F0E8] rounded-2xl p-6 flex flex-col sm:flex-row items-center gap-4 justify-between">
                <div className="flex items-center gap-4">
                  <div className="w-12 h-12 bg-green-100 text-green-600 rounded-full flex items-center justify-center shrink-0">
                    <MessageCircle className="w-6 h-6" />
                  </div>
                  <div>
                    <h4 className="font-semibold text-stone-900">Butuh bantuan?</h4>
                    <p className="text-sm text-stone-500">Chat admin kami jika ada pertanyaan atau permintaan khusus.</p>
                  </div>
                </div>
                <Button variant="outline" className="shrink-0 rounded-xl bg-white border-stone-200 text-stone-700 hover:bg-stone-50" asChild>
                  <a href={`https://wa.me/${whatsappNumber}`} target="_blank" rel="noreferrer">
                    Chat via WhatsApp
                  </a>
                </Button>
              </div>

            </section>
          </div>

          {/* Right Sidebar */}
          <div className="w-full lg:w-[380px] shrink-0">
            <div className="sticky top-24 bg-white rounded-3xl border border-stone-200 shadow-xl shadow-stone-200/50 p-6">
              <h3 className="font-serif text-xl font-semibold mb-6">Ringkasan Booking</h3>
              
              {cartItems.length > 0 ? (
                <>
                  <div className="max-h-[40vh] overflow-y-auto pr-2 mb-6 space-y-4">
                  {cartItems.map((item, idx) => {
                     const room = displayRooms.find((r: any) => r.id === item.roomTypeId);
                     if (!room) return null;
                     const roomSubtotal = Number(room.base_rate) * nights * item.quantity;
                     const extrabedSubtotal = item.extraBeds > 0 ? Number(room.extrabed_rate || 0) * nights * item.extraBeds : 0;
                     
                     return (
                        <div key={idx} className="pb-4 border-b border-stone-100 last:border-b-0 last:pb-0">
                           <div className="flex justify-between items-start mb-2">
                             <div>
                               <h4 className="font-semibold text-stone-900 leading-tight">{room.name}</h4>
                               <p className="text-xs text-stone-500 mt-1">{item.quantity}x Kamar</p>
                             </div>
                             <span className="font-medium text-stone-900">Rp{roomSubtotal.toLocaleString("id-ID")}</span>
                           </div>
                           
                           {item.extraBeds > 0 && (
                             <div className="flex justify-between items-start mt-2 bg-stone-50 p-2.5 rounded-lg border border-stone-100">
                               <div>
                                 <span className="text-xs font-medium text-stone-700">{item.extraBeds}x Extrabed</span>
                               </div>
                               <span className="text-xs font-medium text-stone-900">Rp{extrabedSubtotal.toLocaleString("id-ID")}</span>
                             </div>
                           )}
                        </div>
                     );
                  })}
                  </div>

                  <div className="space-y-3 mb-6 pb-6 border-b border-t pt-6 border-stone-100 text-sm">
                    <div className="flex justify-between">
                      <span className="text-stone-500 flex items-center gap-2"><CalendarDays className="w-4 h-4"/> Check-in</span>
                      <span className="font-medium text-stone-900">{formatDate(form.checkIn)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-stone-500 flex items-center gap-2"><CalendarDays className="w-4 h-4"/> Check-out</span>
                      <span className="font-medium text-stone-900">{formatDate(form.checkOut)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-stone-500 flex items-center gap-2"><Clock className="w-4 h-4"/> Jumlah malam</span>
                      <span className="font-medium text-stone-900">{nights} Malam</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-stone-500 flex items-center gap-2"><Users className="w-4 h-4"/> Tamu</span>
                      <span className="font-medium text-stone-900">{form.adults} Tamu</span>
                    </div>
                  </div>

                  <div className="flex justify-between items-end mb-6">
                    <span className="text-stone-600 font-medium">Total pembayaran</span>
                    <span className="font-serif text-2xl font-semibold text-stone-900">Rp{grandTotal.toLocaleString("id-ID")}</span>
                  </div>
                  {requiresFullPayment(nights) && (
                    <p className="-mt-4 mb-6 text-xs text-amber-700">
                      Mohon diperhatikan: {FULL_PAYMENT_POLICY_TEXT} (tanpa DP).
                    </p>
                  )}
                  
                  {hasAvailabilityConflict && (
                    <p role="alert" className="mb-3 text-sm text-red-600">Kamar tidak tersedia dalam jumlah yang dipilih. Periksa kembali pilihan kamar.</p>
                  )}
                  <div className="space-y-3">
                    <Button 
                      type="submit" 
                      form="booking-form"
                      disabled={pending || nights <= 0 || cartItems.length === 0 || hasAvailabilityConflict}
                      className="w-full h-12 bg-[#364935] hover:bg-[#2A3929] text-white rounded-xl font-medium text-base"
                    >
                      {pending ? "Memproses..." : "Pesan Kamar"}
                    </Button>
                    <Button 
                      variant="outline" 
                      className="w-full h-12 bg-white border-stone-200 text-stone-700 rounded-xl hover:bg-stone-50 flex items-center justify-center gap-2"
                      asChild
                    >
                      <a href={`https://wa.me/${whatsappNumber}`} target="_blank" rel="noreferrer">
                        <MessageCircle className="w-4 h-4 text-green-600" /> Chat admin via WhatsApp
                      </a>
                    </Button>
                  </div>
                  <p className="text-center text-xs text-stone-400 mt-4">
                    Booking mudah & cepat via WhatsApp.
                  </p>
                </>
              ) : (
                <div className="py-12 flex flex-col items-center justify-center text-center">
                  <div className="w-16 h-16 bg-stone-100 rounded-full flex items-center justify-center mb-4">
                    <Search className="w-6 h-6 text-stone-300" />
                  </div>
                  <p className="text-stone-500 text-sm">Tambahkan kamar di sebelah kiri untuk melihat ringkasan pesanan Anda.</p>
                </div>
              )}
            </div>
          </div>
          
        </div>
      </main>

      {/* Benefits Section */}
      <section className="bg-white border-t border-stone-200 py-12">
        <div className="max-w-[1440px] mx-auto px-6">
          <h2 className="font-serif text-2xl font-semibold mb-8 text-center md:text-left">Kenapa memilih Pomah Guesthouse?</h2>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6">
            <div className="flex gap-4 p-4 rounded-2xl bg-[#F9F9F7] border border-stone-100">
              <div className="w-12 h-12 bg-white rounded-xl shadow-sm flex items-center justify-center shrink-0">
                <MapPin className="w-6 h-6 text-amber-600" />
              </div>
              <div>
                <h4 className="font-semibold text-stone-900 text-sm mb-1">Dekat UNNES</h4>
                <p className="text-xs text-stone-500 leading-relaxed">Lokasi strategis dekat kampus UNNES.</p>
              </div>
            </div>
            
            <div className="flex gap-4 p-4 rounded-2xl bg-[#F9F9F7] border border-stone-100">
              <div className="w-12 h-12 bg-white rounded-xl shadow-sm flex items-center justify-center shrink-0">
                <ShieldCheck className="w-6 h-6 text-amber-600" />
              </div>
              <div>
                <h4 className="font-semibold text-stone-900 text-sm mb-1">Area tenang</h4>
                <p className="text-xs text-stone-500 leading-relaxed">Lingkungan nyaman dan bebas bising.</p>
              </div>
            </div>

            <div className="flex gap-4 p-4 rounded-2xl bg-[#F9F9F7] border border-stone-100">
              <div className="w-12 h-12 bg-white rounded-xl shadow-sm flex items-center justify-center shrink-0">
                <Users className="w-6 h-6 text-amber-600" />
              </div>
              <div>
                <h4 className="font-semibold text-stone-900 text-sm mb-1">Cocok untuk keluarga</h4>
                <p className="text-xs text-stone-500 leading-relaxed">Kamar luas, nyaman, dan aman untuk keluarga.</p>
              </div>
            </div>

            <div className="flex gap-4 p-4 rounded-2xl bg-[#F9F9F7] border border-stone-100">
              <div className="w-12 h-12 bg-white rounded-xl shadow-sm flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-6 h-6 text-amber-600" />
              </div>
              <div>
                <h4 className="font-semibold text-stone-900 text-sm mb-1">Booking mudah</h4>
                <p className="text-xs text-stone-500 leading-relaxed">Bisa booking cepat via WhatsApp.</p>
              </div>
            </div>
          </div>
        </div>
      </section>

      <PomahFooter name={propertyName} property={data?.property ?? null} rooms={data?.roomTypes} />
    </div>
  );
}
