// "Empty with a reason" texts (brief §3.6), shared by the summary, the Loss sites list and the map.
import type { Cause, ExportArea } from '@/api/types';
import { formatPeriod } from '@/lib/format';
import { areaLabel, type Period } from '@/lib/select';

export function emptyReason(o: {
  areaMissing: boolean;
  area: ExportArea | null;
  period: Period;
  causes: readonly Cause[];
}): string {
  if (o.areaMissing) return `No boundary for ${areaLabel(o.area)}`;
  if (o.causes.length === 0) return 'No cause is selected';
  // "for Drawn area" reads like a place name; the drawn polygon gets an article instead
  const label = areaLabel(o.area);
  const where = label === 'Drawn area' ? 'the drawn area' : label;
  // DECISIONS 06:55: the object is a "site" on screen, never a "patch"
  return `No sites in ${formatPeriod(o.period)} for ${where}`;
}
