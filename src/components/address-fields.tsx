"use client";
// Street, city, state and ZIP that help each other: pick a city and the state and
// ZIP fill in; type a ZIP and the city fills in. Mismatches get a gentle warning.
import { useId, useState, type ReactNode } from "react";
import { TextField } from "@/components/form-fields";
import { btn } from "@/components/ui";
import { findCity, withCity, withZip, zipWarning, type Address, type Place } from "@/lib/places";

type Names = Record<keyof Address, string>;

const chip = "min-h-11 rounded-full bg-white px-4 text-sm font-medium text-zinc-800 ring-1 ring-zinc-400 hover:bg-zinc-100 md:min-h-8 md:px-3 dark:bg-zinc-900 dark:text-zinc-200 dark:ring-zinc-600 dark:hover:bg-zinc-800";

export function AddressFields({ names, value, error, places, copyFrom, copyLabel, onAddress, children }: {
  names: Names;
  /** Starting value of a field, by its form name. */
  value: (name: string) => string;
  error?: (name: string) => string[] | undefined;
  places: Place[];
  /** Another address that can be copied in with one tap. */
  copyFrom?: Address;
  copyLabel?: string;
  onAddress?: (a: Address) => void;
  children?: ReactNode;
}) {
  const [a, setA] = useState<Address>(() => ({
    line1: value(names.line1),
    line2: value(names.line2),
    city: value(names.city),
    state: value(names.state) || places[0]?.state || "",
    postalCode: value(names.postalCode),
  }));
  const [zipFilledIn, setZipFilledIn] = useState(false);
  const cities = useId();

  const update = (next: Address) => {
    setA(next);
    onAddress?.(next);
  };
  const setCity = (city: string) => {
    const next = withCity(a, city, places, zipFilledIn);
    if (next.postalCode !== a.postalCode) setZipFilledIn(true);
    update(next);
  };
  const setZip = (zip: string) => {
    setZipFilledIn(false);
    update(withZip(a, zip, places));
  };

  const match = findCity(places, a.city, a.state);
  const warning = zipWarning(a, places);

  return (
    <div className="space-y-3">
      {copyFrom?.line1 && copyFrom.line1 !== a.line1 && (
        <button type="button" onClick={() => { setZipFilledIn(false); update({ ...copyFrom, state: copyFrom.state || a.state }); }} className={btn.secondary}>
          {copyLabel ?? "Same as customer address"}
        </button>
      )}
      <datalist id={cities}>
        {places.map((p) => (
          <option key={`${p.city}${p.state}`} value={p.city}>
            {p.state}
          </option>
        ))}
      </datalist>
      <div className="grid gap-3 sm:grid-cols-6">
        <TextField className="sm:col-span-6" name={names.line1} label="Street address" value={a.line1} onValue={(line1) => update({ ...a, line1 })} error={error?.(names.line1)} />
        <TextField className="sm:col-span-6" name={names.line2} label="Apt / suite / unit (optional)" value={a.line2} onValue={(line2) => update({ ...a, line2 })} error={error?.(names.line2)} />
        <div className="space-y-2 sm:col-span-3">
          <TextField name={names.city} label="City" list={cities} autoComplete="off" value={a.city} onValue={setCity} error={error?.(names.city)} />
          {!a.city && (
            <div className="flex flex-wrap gap-2" role="group" aria-label="Most used cities">
              {places.slice(0, 4).map((p) => (
                <button key={p.city} type="button" className={chip} onClick={() => setCity(p.city)}>
                  {p.city}
                </button>
              ))}
            </div>
          )}
        </div>
        <TextField className="sm:col-span-1" name={names.state} label="State" autoComplete="off" value={a.state} onValue={(state) => update({ ...a, state })} error={error?.(names.state)} />
        <div className="space-y-2 sm:col-span-2">
          <TextField name={names.postalCode} label="ZIP" inputMode="numeric" autoComplete="off" value={a.postalCode} onValue={setZip} error={error?.(names.postalCode)} />
          {match && match.zips.length > 1 && !a.postalCode && (
            <div className="flex flex-wrap gap-2" role="group" aria-label={`ZIP codes for ${match.city}`}>
              {match.zips.map((z) => (
                <button key={z} type="button" className={chip} onClick={() => setZip(z)}>
                  {z}
                </button>
              ))}
            </div>
          )}
        </div>
        {warning && (
          <p role="status" className="text-sm font-medium text-amber-800 sm:col-span-6 dark:text-amber-300">
            {warning}
          </p>
        )}
        {children}
      </div>
    </div>
  );
}
