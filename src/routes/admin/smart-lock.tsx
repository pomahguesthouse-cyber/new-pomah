import { createFileRoute } from "@tanstack/react-router";
import { SmartLockPage } from "@/admin/modules/smart-lock/smart-lock-page";

export const Route = createFileRoute("/admin/smart-lock")({
  component: SmartLockPage,
});
