import { createMiddleware } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";
import { ACCESS_DENIED_MESSAGE, resolveStaffAccess, type StaffAccessLevel } from "@/admin/lib/staff-access";

type RoleReader = {
  from: (table: "user_roles") => {
    select: (columns: string) => {
      eq: (
        column: string,
        value: string,
      ) => PromiseLike<{ data: { role: string | null }[] | null; error: unknown }>;
    };
  };
};

// Role dibaca dengan client milik pemanggil (RLS: hanya baris miliknya sendiri).
async function loadStaffAccess(supabase: unknown, userId: string): Promise<StaffAccessLevel> {
  const { data, error } = await (supabase as RoleReader)
    .from("user_roles")
    .select("role")
    .eq("user_id", userId);
  if (error) throw new Error("Gagal memeriksa izin. Coba lagi.");
  return resolveStaffAccess((data ?? []).map((row) => row.role));
}

/** Admin, staff, atau manager. */
export const requireStaff = createMiddleware({ type: "function" })
  .middleware([requireSupabaseAuth])
  .server(async ({ next, context }) => {
    const staffAccess = await loadStaffAccess(context.supabase, context.userId);
    if (staffAccess === "none") throw new Error(ACCESS_DENIED_MESSAGE);
    return next({ context: { staffAccess } });
  });

/** Hanya admin atau staff — manager ditolak. */
export const requireFullStaff = createMiddleware({ type: "function" })
  .middleware([requireSupabaseAuth])
  .server(async ({ next, context }) => {
    const staffAccess = await loadStaffAccess(context.supabase, context.userId);
    if (staffAccess !== "full") throw new Error(ACCESS_DENIED_MESSAGE);
    return next({ context: { staffAccess } });
  });
