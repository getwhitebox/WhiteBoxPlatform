// Rules for sorting bank transactions into categories. No database here.
import type { BankTreatment } from "@/generated/prisma/client";

export const DEFAULT_CATEGORIES: { key: string; name: string; treatment: BankTreatment }[] = [
  { key: "fuel", name: "Fuel", treatment: "EXPENSE" },
  { key: "repairs", name: "Truck and box repairs", treatment: "EXPENSE" },
  { key: "yard", name: "Yard rent and utilities", treatment: "EXPENSE" },
  { key: "insurance", name: "Insurance", treatment: "EXPENSE" },
  { key: "supplies", name: "Supplies and tools", treatment: "EXPENSE" },
  { key: "payroll", name: "Payroll and helpers", treatment: "EXPENSE" },
  { key: "phone", name: "Phone, internet and software", treatment: "EXPENSE" },
  { key: "advertising", name: "Advertising", treatment: "EXPENSE" },
  { key: "professional", name: "Accountant and legal", treatment: "EXPENSE" },
  { key: "fees", name: "Bank fees and interest", treatment: "EXPENSE" },
  { key: "licenses", name: "Licenses and business taxes", treatment: "EXPENSE" },
  { key: "travel", name: "Travel and meals", treatment: "EXPENSE" },
  { key: "other", name: "Other expense", treatment: "EXPENSE" },
  { key: "customers", name: "Customer payments", treatment: "CUSTOMER_PAYMENT" },
  { key: "other_income", name: "Other income", treatment: "OTHER_INCOME" },
  { key: "loans", name: "Loans", treatment: "NOT_PROFIT" },
  { key: "owner", name: "Owner money in or out", treatment: "NOT_PROFIT" },
  { key: "sales_tax", name: "Sales tax paid to the state", treatment: "NOT_PROFIT" },
  { key: "equipment", name: "Trucks and boxes bought", treatment: "NOT_PROFIT" },
  { key: "transfer", name: "Between my own accounts", treatment: "TRANSFER" },
];

/** Longest match first. Anything not listed waits for a person to sort it. */
const FROM_BANK: [string, string][] = [
  ["LOAN_PAYMENTS_CREDIT_CARD_PAYMENT", "transfer"],
  ["LOAN_", "loans"],
  ["TRANSPORTATION_GAS", "fuel"],
  ["TRANSPORTATION_", "travel"],
  ["TRAVEL_", "travel"],
  ["FOOD_AND_DRINK_", "travel"],
  ["GENERAL_SERVICES_INSURANCE", "insurance"],
  ["GENERAL_SERVICES_AUTOMOTIVE", "repairs"],
  ["GENERAL_SERVICES_ACCOUNTING", "professional"],
  ["GENERAL_SERVICES_CONSULTING", "professional"],
  ["GENERAL_SERVICES_POSTAGE", "supplies"],
  ["RENT_AND_UTILITIES_TELEPHONE", "phone"],
  ["RENT_AND_UTILITIES_INTERNET", "phone"],
  ["RENT_AND_UTILITIES_", "yard"],
  ["HOME_IMPROVEMENT_", "supplies"],
  ["GENERAL_MERCHANDISE_", "supplies"],
  ["BANK_FEES_", "fees"],
];

/** Suggested category key, or null when a person should decide. */
export function suggestCategory(t: { amountCents: number; category: string | null; merchant: string | null; description: string }): string | null {
  const text = `${t.merchant ?? ""} ${t.description}`.toLowerCase();
  if (t.amountCents > 0) {
    if (t.category === "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT") return "transfer";
    if (/\b(stripe|square|squareup)\b/.test(text)) return "customers";
    if (t.category === "INCOME_INTEREST_EARNED") return "other_income";
    // Refunds go back to the category the purchase came from.
    if (!t.category || /^(TRANSFER_|INCOME_|LOAN_|OTHER)/.test(t.category)) return null;
  }
  return FROM_BANK.find(([start]) => t.category?.startsWith(start))?.[1] ?? null;
}

/** "MAVERIK #407" → "maverik", so the next visit is recognised. */
export function merchantKey(merchant: string | null, description: string): string {
  return (merchant || description).toLowerCase().replace(/[^a-z\s]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60);
}

/** "Check 1048" or "Mobile deposit" could be anyone, so never remember those. */
export const canRemember = (key: string) =>
  key.length >= 3 && !/^(check|deposit|mobile|atm|withdrawal|transfer|online|zelle|venmo|cash|payment|wire|ach|debit|credit|pos|purchase|no description)\b/.test(key);
