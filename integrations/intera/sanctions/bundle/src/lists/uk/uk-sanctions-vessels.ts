import type { SanctionsRecord } from '../../types';
import { downloadText } from '../download';
import type { ISanctionsList } from '../list-cache';
import { blankToNull, joinValues, slashDateToIso } from '../text';
import { addVesselRow, extractImoNumbers } from '../vessels/vessel-fields';
import {
  childText,
  firstChild,
  listItems,
  parseXml,
  type IXmlElement,
} from '../xml';

/**
 * Ships of the UK Sanctions List (FCDO), read from its XML export (root
 * `<Designations>`, one `<Designation>` per listed subject, ships marked
 * `<IndividualEntityShip>Ship`).
 *
 * Measured on the 2026-12-02 file: 694 ships (655 under the Russia regime,
 * 37 DPRK, 2 Libya), 693 distinct IMO numbers. Some designations repeat their
 * number (`IMO9274434` three times, with the flag and type repeated alike),
 * so values are de-duplicated per designation. Dates are `DD/MM/YYYY`.
 */
export const UK_LIST_SOURCE = 'UK';

const SHIP_SUBJECT = 'Ship';

export async function loadUkVessels(url: string): Promise<ISanctionsList> {
  const xml = await downloadText(url);
  return readUkVessels(xml);
}

/** Separate from the download so it can be run over a saved file. */
export function readUkVessels(xml: string): ISanctionsList {
  let root: IXmlElement;
  try {
    root = parseXml(xml);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(
      `The UK sanctions file is not well-formed XML (${reason}) — the download ` +
        'address may be answering with a web page instead of the export.',
    );
  }
  if (root.name !== 'Designations') {
    throw new Error(
      `The UK sanctions file has root <${root.name}>, expected <Designations> — ` +
        'the download address may be answering with something else.',
    );
  }

  const generatedAt = slashDateToIso(childText(root, 'DateGenerated'), 'day-first');
  const rowsByImo = new Map<string, SanctionsRecord>();
  let shipCount = 0;
  for (const designation of root.children) {
    if (designation.name !== 'Designation') {
      continue;
    }
    if (childText(designation, 'IndividualEntityShip')?.trim() === SHIP_SUBJECT) {
      shipCount += 1;
      readShip(designation, generatedAt, rowsByImo);
    }
    designation.children.length = 0;
  }
  root.children.length = 0;
  // Already one row per IMO number, so the IMO cut is the rows themselves.
  const rows = [...rowsByImo.values()];
  return { rows, imoRows: rows, entityCount: shipCount, generatedAt };
}

function readShip(
  designation: IXmlElement,
  generatedAt: string | null,
  rowsByImo: Map<string, SanctionsRecord>,
): void {
  const ships = listItems(designation, 'ShipDetails', 'Ship');
  const shipValues = (list: string, item: string): Array<string | undefined> =>
    ships.flatMap((ship) => listItems(ship, list, item).map((value) => value.text));

  const imoNumbers = new Set(
    shipValues('IMONumbers', 'IMONumber').flatMap(extractImoNumbers),
  );
  if (imoNumbers.size === 0) {
    return;
  }

  const names = listItems(designation, 'Names', 'Name');
  const primary = names.find((name) => isPrimaryName(childText(name, 'NameType')));
  const primaryName = primary ? fullName(primary) : undefined;
  const sanctionsImposed = blankToNull(childText(designation, 'SanctionsImposed'));

  const shared: SanctionsRecord = {
    list_source: UK_LIST_SOURCE,
    vessel_name: blankToNull(primaryName ?? (names[0] && fullName(names[0]))),
    other_names: joinValues(
      names
        .map(fullName)
        .filter((name) => name !== undefined && name !== primaryName),
    ),
    flag: joinValues(shipValues('CurrentBelievedFlagOfShips', 'CurrentBelievedFlagOfShip')),
    vessel_type: joinValues(shipValues('TypeOfShipDetails', 'TypeOfShip')),
    programme: blankToNull(childText(designation, 'RegimeName')),
    listed_on: slashDateToIso(childText(designation, 'DateDesignated'), 'day-first'),
    remark: joinValues([
      sanctionsImposed === null ? null : `Sanctions imposed: ${sanctionsImposed}`,
      childText(designation, 'OtherInformation'),
    ]),
    entity_id: blankToNull(childText(designation, 'UniqueID')),
    list_generated_at: generatedAt,
  };
  for (const imo of imoNumbers) {
    addVesselRow(rowsByImo, { imo, ...shared });
  }
}

/** The file spells it "Primary name" and "Primary Name" alike. */
function isPrimaryName(nameType: string | undefined): boolean {
  return nameType?.trim().toLowerCase() === 'primary name';
}

/** `Name6` holds a ship's or an entity's whole name; `Name1`–`Name5` a person's parts. */
function fullName(name: IXmlElement): string | undefined {
  const whole = childText(name, 'Name6')?.trim();
  if (whole) {
    return whole;
  }
  const parts = ['Name1', 'Name2', 'Name3', 'Name4', 'Name5']
    .map((part) => childText(name, part)?.trim())
    .filter((part): part is string => !!part);
  return parts.length > 0 ? parts.join(' ') : undefined;
}
