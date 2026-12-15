import { useState, useEffect } from "react";
import { useNavigate, useRouterState } from "@tanstack/react-router";
import {
  Search,
  BedDouble,
  Bell,
  Sun,
  Moon,
  LogOut,
  User as UserIcon,
  Settings as SettingsIcon,
  Sparkles,
  Command as CommandIcon,
} from "lucide-react";

import { SidebarTrigger } from "@/components/ui/sidebar";
import { Button } from "@/components/ui/button";
import { Separator } from "@/components/ui/separator";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import {
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { useTheme } from "@/hooks/use-theme";
import { supabase } from "@/integrations/supabase/client";
import { cn } from "@/lib/utils";
import { isManagerAllowedPath } from "@/admin/lib/staff-access";
import { useStaffAccess } from "@/admin/lib/use-staff-access";
import { clearAdminAssignFlag, clearAuthNext, clearStaffSessionHint } from "@/lib/auth-return";
import { unregisterStaffPush } from "@/lib/native-admin";

const SECTION_TITLES: Record<string, string> = {
  "/admin": "Overview",
  "/admin/calendar": "Calendar",
  "/admin/bookings": "Bookings",
  "/admin/rooms": "Rooms",
  "/admin/media": "Media Library",
  "/admin/pages": "Page Builder",
  "/admin/explore": "City Guide",
  "/admin/content-manager": "Content Manager",
  "/admin/pricing-calendar": "Calendar Pricing",
  "/admin/competitor-prices": "PriceS Analyst",
  "/admin/whatsapp": "WhatsApp",
  "/admin/complaints": "Komplain",
  "/admin/facility-kb": "Info Fasilitas",
  "/admin/training-suggestions": "Belajar dari Staf",
  "/admin/handoff": "Human Handoff",
  "/admin/booking-form-logs": "Log Form Booking",
  "/admin/notifications": "Log Notifikasi",
  "/admin/whatsapp-corrections": "WhatsApp Corrections",
  "/admin/training": "Chatbot Training",
  "/admin/routing-debug": "Routing Debug",
  "/admin/health": "Health Chatbot",
  "/admin/analytics": "Analytics",
  "/admin/seo": "SEO",
  "/admin/settings": "Settings",
};

const COMMANDS = [
  { to: "/admin", label: "Overview" },
  { to: "/admin/calendar", label: "Calendar" },
  { to: "/admin/bookings", label: "Bookings" },
  { to: "/admin/rooms", label: "Rooms" },
  { to: "/admin/media", label: "Media Library" },
  { to: "/admin/pages", label: "Page Builder" },
  { to: "/admin/explore", label: "City Guide" },
  { to: "/admin/content-manager", label: "Content Manager" },
  { to: "/admin/pricing-calendar", label: "Calendar Pricing" },
  { to: "/admin/competitor-prices", label: "PriceS Analyst" },
  { to: "/admin/whatsapp", label: "WhatsApp" },
  { to: "/admin/complaints", label: "Komplain" },
  { to: "/admin/handoff", label: "Human Handoff" },
  { to: "/admin/facility-kb", label: "Info Fasilitas" },
  { to: "/admin/training-suggestions", label: "Belajar dari Staf" },
  { to: "/admin/booking-form-logs", label: "Log Form Booking" },
  { to: "/admin/notifications", label: "Log Notifikasi" },
  { to: "/admin/whatsapp-corrections", label: "WhatsApp Corrections" },
  { to: "/admin/training", label: "Chatbot Training" },
  { to: "/admin/routing-debug", label: "Routing Debug" },
  { to: "/admin/health", label: "Health Chatbot" },
  { to: "/admin/analytics", label: "Analytics" },
  { to: "/admin/seo", label: "SEO" },
  { to: "/admin/settings", label: "Settings" },
];

function initials(name?: string | null) {
  if (!name) return "P";
  return name
    .split(" ")
    .map((p) => p[0])
    .filter(Boolean)
    .slice(0, 2)
    .join("")
    .toUpperCase();
}

export function AdminTopbar({
  fullName,
  email,
}: {
  fullName?: string | null;
  email?: string | null;
}) {
  const navigate = useNavigate();
  const { theme, toggle } = useTheme();
  const path = useRouterState({ select: (s) => s.location.pathname });
  const [open, setOpen] = useState(false);
  // Manager hanya melihat pintasan ke halaman yang boleh dibukanya.
  const managerOnly = useStaffAccess().data === "manager";
  const commands = managerOnly ? COMMANDS.filter((c) => isManagerAllowedPath(c.to)) : COMMANDS;

  const calendarChrome = path === "/admin/calendar" || path.startsWith("/admin/calendar/");
  const title =
    SECTION_TITLES[path] ??
    (path !== "/admin"
      ? path
          .replace(/^\/admin\/?/, "")
          .replace(/-/g, " ")
          .replace(/\b\w/g, (m) => m.toUpperCase())
      : "Overview");

  // Cmd/Ctrl + K
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setOpen((o) => !o);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const signOut = async () => {
    clearStaffSessionHint();
    clearAuthNext();
    clearAdminAssignFlag();
    console.info("[auth] sign out, redirect to /login");
    await unregisterStaffPush();
    await supabase.auth.signOut();
    navigate({ to: "/login", search: { next: undefined } });
  };

  return (
    <>
      <header className="admin-topbar sticky top-0 z-30 flex items-center gap-2 border-b border-border bg-background/75 backdrop-blur-md supports-[backdrop-filter]:bg-background/60">
        <SidebarTrigger className="-ml-1 max-md:hidden" />
        <Separator orientation="vertical" className="mr-1 h-5 max-md:hidden" />

        <div className="flex min-w-0 items-center gap-2.5">
          <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground shadow-sm">
            <BedDouble className="h-4 w-4" />
          </span>
          <div className="flex min-w-0 flex-col">
            <p className="truncate text-sm font-semibold uppercase leading-none tracking-[0.14em]">
              Pomah Guesthouse
            </p>
            <p className="mt-0.5 hidden truncate font-mono text-[10px] uppercase tracking-[0.18em] text-muted-foreground sm:block">
              {title}
            </p>
          </div>
        </div>

        <div className="ml-auto flex items-center gap-1.5">
          {/* Search trigger */}
          <button
            onClick={() => setOpen(true)}
            className={cn(
              "hidden h-9 items-center gap-2 rounded-md border border-input bg-card/40 px-3 text-left text-sm text-muted-foreground transition-colors hover:bg-accent/10 hover:text-foreground",
              calendarChrome ? "w-52 min-[1100px]:flex" : "w-64 md:flex",
            )}
          >
            <Search className="h-4 w-4" />
            <span className="flex-1 truncate">Search…</span>
            <kbd className="pointer-events-none inline-flex h-5 select-none items-center gap-0.5 rounded border border-border bg-muted/60 px-1.5 font-mono text-[10px] font-medium text-muted-foreground">
              <CommandIcon className="h-3 w-3" />K
            </kbd>
          </button>
          <Button
            variant="ghost"
            size="icon"
            className={calendarChrome ? "min-[1100px]:hidden" : "md:hidden"}
            onClick={() => setOpen(true)}
            aria-label="Search"
          >
            <Search className="h-4 w-4" />
          </Button>

          {/* AI status */}
          <div className="hidden items-center gap-1.5 rounded-full border border-border bg-card/40 px-2.5 py-1 lg:flex">
            <Sparkles className="h-3 w-3 text-accent" />
            <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-muted-foreground">
              AI
            </span>
            <span className="relative ml-0.5 flex h-1.5 w-1.5">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-500 opacity-60" />
              <span className="relative inline-flex h-1.5 w-1.5 rounded-full bg-emerald-500" />
            </span>
          </div>

          {/* Notifications */}
          <Popover>
            <PopoverTrigger asChild>
              <Button variant="ghost" size="icon" aria-label="Notifications" className="relative">
                <Bell className="h-4 w-4" />
                <span className="absolute right-1.5 top-1.5 h-1.5 w-1.5 rounded-full bg-accent" />
              </Button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-80 p-0">
              <div className="border-b border-border p-3">
                <p className="text-sm font-semibold">Notifications</p>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Latest activity across your property
                </p>
              </div>
              <div className="max-h-72 overflow-auto">
                <div className="px-3 py-8 text-center text-xs text-muted-foreground">
                  No notifications yet.
                </div>
              </div>
              <div className="border-t border-border p-2">
                <Button
                  variant="ghost"
                  size="sm"
                  className="w-full justify-center text-xs"
                  disabled
                >
                  View all
                </Button>
              </div>
            </PopoverContent>
          </Popover>

          {/* Theme toggle */}
          <Button
            variant="ghost"
            size="icon"
            onClick={toggle}
            aria-label={theme === "dark" ? "Switch to light mode" : "Switch to dark mode"}
          >
            {theme === "dark" ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
          </Button>

          <Separator orientation="vertical" className="mx-1 h-5" />

          {/* Profile */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button variant="ghost" className="h-9 gap-2 px-2">
                <Avatar className="h-7 w-7">
                  <AvatarFallback className="bg-primary text-primary-foreground text-xs font-semibold">
                    {initials(fullName ?? email)}
                  </AvatarFallback>
                </Avatar>
                <span
                  className={cn(
                    "hidden max-w-[120px] truncate text-sm font-medium",
                    calendarChrome ? "min-[1100px]:inline" : "md:inline",
                  )}
                >
                  {fullName ?? email ?? "Staff"}
                </span>
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-56">
              <DropdownMenuLabel>
                <div className="flex flex-col">
                  <span className="text-sm">{fullName ?? "Staff"}</span>
                  {email && (
                    <span className="text-xs font-normal text-muted-foreground">{email}</span>
                  )}
                </div>
              </DropdownMenuLabel>
              <DropdownMenuSeparator />
              {!managerOnly && (
                <>
                  <DropdownMenuItem onClick={() => navigate({ to: "/admin/settings" })}>
                    <UserIcon className="mr-2 h-4 w-4" />
                    Profile
                  </DropdownMenuItem>
                  <DropdownMenuItem onClick={() => navigate({ to: "/admin/settings" })}>
                    <SettingsIcon className="mr-2 h-4 w-4" />
                    Settings
                  </DropdownMenuItem>
                  <DropdownMenuSeparator />
                </>
              )}
              <DropdownMenuItem
                onClick={signOut}
                className="text-destructive focus:text-destructive"
              >
                <LogOut className="mr-2 h-4 w-4" />
                Sign out
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </header>

      <CommandDialog open={open} onOpenChange={setOpen}>
        <CommandInput placeholder="Jump to a section…" />
        <CommandList>
          <CommandEmpty>No results.</CommandEmpty>
          <CommandGroup heading="Navigation">
            {commands.map((c) => (
              <CommandItem
                key={c.to}
                value={c.label}
                onSelect={() => {
                  setOpen(false);
                  navigate({ to: c.to });
                }}
              >
                {c.label}
              </CommandItem>
            ))}
          </CommandGroup>
        </CommandList>
      </CommandDialog>
    </>
  );
}
