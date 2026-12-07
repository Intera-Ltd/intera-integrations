import type { IDataSourceFieldDescriptor, SanctionsRecord } from '../../types';
import { MULTI_VALUE_SEPARATOR } from '../../constants';
import { joinValues } from '../text';

/**
 * Columns of the sanctioned-vessels data source.
 *
 * Grain: one row per IMO ship number per list. A vessel listed by OFAC and by
 * the UK is two rows that differ in `list_source`, so the record key is
 * (`imo`, `list_source`). A list that names one IMO number in several entries
 * still yields one row for it: the entries are merged (see
 * {@link addVesselRow}).
 */
export const VESSEL_FIELDS: IDataSourceFieldDescriptor[] = [
  {
    name: 'imo',
    type: 'string',
    label: 'IMO ship number (7 digits, no "IMO" prefix)',
    identity: true,
  },
  {
    name: 'list_source',
    type: 'string',
    label: 'List the row comes from (OFAC, UK)',
    identity: true,
  },
  { name: 'vessel_name', type: 'string', label: 'Vessel name as listed' },
  {
    name: 'other_names',
    type: 'string',
    label: 'Former names and aliases ("; "-separated)',
  },
  { name: 'flag', type: 'string', label: 'Flag (current or believed, as listed)' },
  { name: 'vessel_type', type: 'string', label: 'Vessel type' },
  {
    name: 'programme',
    type: 'string',
    label: 'Sanctions programme or regime ("; "-separated)',
  },
  {
    name: 'listed_on',
    type: 'date',
    label: 'Designation date (UK only; the OFAC SDN file does not carry it)',
  },
  { name: 'remark', type: 'string', label: 'Remarks' },
  {
    name: 'entity_id',
    type: 'string',
    label: "The list's own id of the entry (OFAC uid, UK unique id)",
  },
  {
    name: 'list_generated_at',
    type: 'date',
    label: 'When the publisher generated the list file',
  },
];

/** A 7-digit IMO ship number found in `text`, without the "IMO" prefix. */
export function extractImoNumbers(text: string | undefined): string[] {
  if (!text) {
    return [];
  }
  return [...text.matchAll(/(?<!\d)(\d{7})(?!\d)/g)].map((match) => match[1]);
}

/** Columns joined when one list names the same IMO number more than once. */
const MERGED_COLUMNS = [
  'vessel_name',
  'other_names',
  'flag',
  'vessel_type',
  'programme',
  'remark',
  'entity_id',
] as const;

/**
 * Adds `row` under its IMO number, or merges it into the row already there.
 * Merging keeps the earliest designation date and joins the distinct text
 * values, so nothing a second entry says about the vessel is lost.
 */
export function addVesselRow(
  rowsByImo: Map<string, SanctionsRecord>,
  row: SanctionsRecord,
): void {
  const imo = String(row.imo);
  const existing = rowsByImo.get(imo);
  if (existing === undefined) {
    rowsByImo.set(imo, row);
    return;
  }
  for (const column of MERGED_COLUMNS) {
    existing[column] = joinValues(
      [existing[column], row[column]]
        .flatMap((value) => (typeof value === 'string' ? value.split(MULTI_VALUE_SEPARATOR) : [])),
    );
  }
  const dates = [existing.listed_on, row.listed_on].filter(
    (value): value is string => typeof value === 'string',
  );
  existing.listed_on = dates.length > 0 ? dates.sort()[0] : null;
}
