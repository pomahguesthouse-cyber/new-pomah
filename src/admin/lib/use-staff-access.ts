import { useQuery } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { resolveStaffAccess, type StaffAccessLevel } from "@/admin/lib/staff-access";

export const STAFF_ACCESS_QUERY_KEY = ["staff-access"] as const;

/** Membaca role milik pengguna yang sedang masuk (RLS: baris sendiri saja). */
export async function fetchStaffAccess(): Promise<StaffAccessLevel> {
  const { data: sessionData } = await supabase.auth.getSession();
  const userId = sessionData.session?.user.id;
  if (!userId) throw new Error("Sesi belum tersedia");
  const { data, error } = await supabase.from("user_roles").select("role").eq("user_id", userId);
  if (error) throw error;
  return resolveStaffAccess((data ?? []).map((row) => row.role));
}

/** Hanya untuk tampilan — penegakan izin ada di server dan database. */
export function useStaffAccess() {
  return useQuery({
    queryKey: STAFF_ACCESS_QUERY_KEY,
    queryFn: fetchStaffAccess,
    staleTime: 60_000,
    retry: 2,
  });
}
