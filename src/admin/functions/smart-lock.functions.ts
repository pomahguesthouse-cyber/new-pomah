/**
 * Smart Lock PIN — server functions for the admin page.
 *
 * Thin wrappers over the shared Tuya client (tuya-lock.server.ts) so staff can
 * create / list / delete temporary door-lock passwords. Admin/staff only.
 */

import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";
import { requireFullStaff } from "@/admin/lib/role-guard";
import {
  listTempPasswords,
  createTempPassword,
  deleteTempPassword,
} from "@/admin/lib/tuya-lock.server";

const deviceInput = z.object({ deviceId: z.string().trim().min(1).max(64) });

export const listLockCodes = createServerFn({ method: "POST" })
  .middleware([requireFullStaff])
  .inputValidator((d) => deviceInput.parse(d))
  .handler(async ({ data }) => {
    return await listTempPasswords(data.deviceId);
  });

const createInput = z.object({
  deviceId: z.string().trim().min(1).max(64),
  name: z.string().trim().max(60).default("Tamu"),
  pin: z.string().trim().regex(/^\d{7}$/, "PIN lock WiFi harus tepat 7 digit angka"),
  start: z.number().int().positive(), // epoch detik
  end: z.number().int().positive(),
});

export const createLockCode = createServerFn({ method: "POST" })
  .middleware([requireFullStaff])
  .inputValidator((d) => createInput.parse(d))
  .handler(async ({ data }) => {
    return await createTempPassword(data);
  });

const deleteInput = z.object({
  deviceId: z.string().trim().min(1).max(64),
  passwordId: z.union([z.string(), z.number()]).transform((v) => String(v)),
});

export const deleteLockCode = createServerFn({ method: "POST" })
  .middleware([requireFullStaff])
  .inputValidator((d) => deleteInput.parse(d))
  .handler(async ({ data }) => {
    return await deleteTempPassword(data.deviceId, data.passwordId);
  });
