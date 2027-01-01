// A made-up bank for trying the screens and for tests. Never on the live site.
import "server-only";
import type { BankProvider, BankTxn } from "./types";

const DAY = 86400000;
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

/** What happens at the made-up bank on one day. Same day in, same answer out. */
function dayOf(item: string, date: string): BankTxn[] {
  const d = new Date(`${date}T00:00:00Z`);
  const [dom, dow, n] = [d.getUTCDate(), d.getUTCDay(), Math.floor(d.getTime() / DAY)];
  const list: BankTxn[] = [];
  const add = (account: "checking" | "card", dollars: number, description: string, merchant: string | null, category: string | null) =>
    list.push({ id: `${item}:${date}:${list.length}`, accountId: `${item}:${account}`, date, amountCents: Math.round(dollars * 100), description, merchant, category, pending: false, replacesId: null });
  if (dow === 2 || dow === 5) add("card", -(68 + (n % 7) * 6.35), `MAVERIK #${400 + (n % 9)}`, "Maverik", "TRANSPORTATION_GAS");
  if (dow === 1) add("checking", 740 + (n % 5) * 185, "STRIPE TRANSFER", "Stripe", "TRANSFER_IN_DEPOSIT");
  if (dow === 3) add("card", -(24 + (n % 6) * 9.8), "THE HOME DEPOT 4411", "The Home Depot", "HOME_IMPROVEMENT_HARDWARE");
  if (dom === 1) add("checking", -850, "RED ROCK YARD RENTAL", "Red Rock Yard Rental", "RENT_AND_UTILITIES_RENT");
  if (dom === 3) add("checking", -412.6, "PROGRESSIVE COMMERCIAL", "Progressive", "GENERAL_SERVICES_INSURANCE");
  if (dom === 5) add("card", -96.2, "VERIZON WIRELESS", "Verizon", "RENT_AND_UTILITIES_TELEPHONE");
  if (dom === 8) add("checking", 370, "MOBILE DEPOSIT", null, "TRANSFER_IN_DEPOSIT");
  if (dom === 10) add("checking", -640, "TRUCK LOAN PMT 0093", "Desert Credit Union", "LOAN_PAYMENTS_CAR_PAYMENT");
  if (dom === 12) add("card", -145, "SQ *DESERT SIGN CO", null, "OTHER_OTHER");
  if (dom === 15) add("checking", -1500, "ONLINE TRANSFER TO PERSONAL CHK", null, "TRANSFER_OUT_ACCOUNT_TRANSFER");
  if (dom === 18) add("card", -389.9, "BIG O TIRES", "Big O Tires", "GENERAL_SERVICES_AUTOMOTIVE");
  if (dom === 22) add("checking", -260, "CHECK 1048", null, null);
  if (dom === 25) {
    add("checking", -900, "CARD PAYMENT THANK YOU", null, "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT");
    add("card", 900, "PAYMENT RECEIVED", null, "LOAN_PAYMENTS_CREDIT_CARD_PAYMENT");
  }
  return list;
}

export const demoProvider: BankProvider = {
  id: "demo",
  async linkToken() {
    throw new Error("The made-up bank has no sign-in.");
  },
  async exchange() {
    return { accessToken: `demo-${crypto.randomUUID()}`, itemId: "", institutionId: "demo", institutionName: "Made-up Bank (practice)" };
  },
  async accounts(token) {
    return [
      { id: `${token}:checking`, name: "Business Checking", mask: "4821", type: "depository", balanceCents: 1284210 },
      { id: `${token}:card`, name: "Business Card", mask: "7710", type: "credit", balanceCents: 61235 },
    ];
  },
  async changes(token, cursor) {
    const today = Date.parse(iso(Date.now()));
    const added: BankTxn[] = [];
    for (let t = cursor ? Date.parse(cursor) + DAY : today - 120 * DAY; t <= today; t += DAY) added.push(...dayOf(token, iso(t)));
    return { added, modified: [], removed: [], cursor: iso(today) };
  },
  async disconnect() {},
};
