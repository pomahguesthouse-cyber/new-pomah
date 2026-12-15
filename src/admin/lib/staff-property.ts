/**
 * Profil properti yang aman untuk seluruh tim (tanpa API key / token).
 * Tabel `properties` hanya terbaca admin; manager memakai RPC ini.
 */
export async function readStaffPropertyProfile(
  supabase: unknown,
): Promise<Record<string, unknown> | null> {
  const client = supabase as {
    rpc: (fn: string) => PromiseLike<{ data: unknown; error: { message?: string } | null }>;
  };
  const { data, error } = await client.rpc("get_staff_property_profile");
  if (error || !data || typeof data !== "object") return null;
  return data as Record<string, unknown>;
}
