import type { ReactNode } from "react";
import { SettingsTabs } from "@/components/settings-tabs";

const TABS = [
  { href: "/settings/categories", label: "Customer categories" },
  { href: "/settings/container-types", label: "Container types & pricing" },
  { href: "/settings/scheduling", label: "Scheduling" },
  { href: "/settings/yards", label: "Yards" },
  { href: "/settings/reminders", label: "Reminders" },
  { href: "/settings/billing", label: "Billing" },
  { href: "/settings/contracts", label: "Contract wording" },
  { href: "/settings/sales-tax", label: "Sales tax" },
  { href: "/settings/bank", label: "Bank" },
];

export default function SettingsLayout({ children }: { children: ReactNode }) {
  return (
    <div className="space-y-4">
      <SettingsTabs tabs={TABS} />
      {children}
    </div>
  );
}
