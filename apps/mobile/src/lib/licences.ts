// The Open-source licences screen's list (licences.generated.json). Pure, so tested.
export interface LicenceEntry {
  name: string;
  version: string;
  licence: string;
  repository: string | null;
  /** Index into the file's `texts`, or null when the package has no licence file. */
  text: number | null;
}

/** Packages whose name or licence contains the query (case-insensitive). */
export function filterLicences(list: LicenceEntry[], q: string): LicenceEntry[] {
  const t = q.trim().toLowerCase();
  if (!t) return list;
  return list.filter((p) => p.name.toLowerCase().includes(t) || p.licence.toLowerCase().includes(t));
}
