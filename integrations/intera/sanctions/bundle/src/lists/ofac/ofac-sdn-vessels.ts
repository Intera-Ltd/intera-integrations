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
 * Vessels of the OFAC Specially Designated Nationals list, read from the
 * Sanctions List Service's `SDN.XML` (root `<sdnList>`, one `<sdnEntry>` per
 * listed subject).
 *
 * Measured on the 2026-12-02 file: 1 570 entries typed `Vessel`, 1 557 of
 * them with an IMO number, never more than one per entry. The number sits in
 * `idList` as `Vessel Registration Identification` / `IMO 9212905`. Ten
 * `Entity` entries carry the same id type, but with the IMO *company* numbers
 * of shipping companies, so only `Vessel` entries are read. The file has no
 * designation date; `listed_on` stays empty for OFAC rows.
 */
export const OFAC_LIST_SOURCE = 'OFAC';

const VESSEL_ID_TYPE = 'Vessel Registration Identification';

export async function loadOfacVessels(url: string): Promise<ISanctionsList> {
  const xml = await downloadText(url);
  return readOfacVessels(xml);
}

/** Separate from the download so it can be run over a saved file. */
export function readOfacVessels(xml: string): ISanctionsList {
  let root: IXmlElement;
  try {
    root = parseXml(xml);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new Error(
      `The OFAC SDN file is not well-formed XML (${reason}) — the download ` +
        'address may be answering with a web page instead of the export.',
    );
  }
  if (root.name !== 'sdnList') {
    throw new Error(
      `The OFAC SDN file has root <${root.name}>, expected <sdnList> — the ` +
        'download address may be answering with something else.',
    );
  }

  const publishInformation = firstChild(root, 'publshInformation');
  const generatedAt = slashDateToIso(
    publishInformation && firstChild(publishInformation, 'Publish_Date')?.text,
    'month-first',
  );

  const rowsByImo = new Map<string, SanctionsRecord>();
  let vesselCount = 0;
  for (const entry of root.children) {
    if (entry.name !== 'sdnEntry') {
      continue;
    }
    if (childText(entry, 'sdnType') === 'Vessel') {
      vesselCount += 1;
      readVessel(entry, generatedAt, rowsByImo);
    }
    entry.children.length = 0;
  }
  root.children.length = 0;
  // Already one row per IMO number, so the IMO cut is the rows themselves.
  const rows = [...rowsByImo.values()];
  return { rows, imoRows: rows, entityCount: vesselCount, generatedAt };
}

function readVessel(
  entry: IXmlElement,
  generatedAt: string | null,
  rowsByImo: Map<string, SanctionsRecord>,
): void {
  const ids = listItems(entry, 'idList', 'id');
  const imoNumbers = new Set(
    ids
      .filter((id) => childText(id, 'idType') === VESSEL_ID_TYPE)
      .flatMap((id) => extractImoNumbers(childText(id, 'idNumber'))),
  );
  if (imoNumbers.size === 0) {
    return;
  }

  const vesselInfo = firstChild(entry, 'vesselInfo');
  const shared: SanctionsRecord = {
    list_source: OFAC_LIST_SOURCE,
    vessel_name: blankToNull(childText(entry, 'lastName')),
    other_names: joinValues(
      listItems(entry, 'akaList', 'aka').map((aka) => childText(aka, 'lastName')),
    ),
    flag: blankToNull(vesselInfo && childText(vesselInfo, 'vesselFlag')),
    vessel_type: blankToNull(vesselInfo && childText(vesselInfo, 'vesselType')),
    programme: joinValues(
      listItems(entry, 'programList', 'program').map((program) => program.text),
    ),
    listed_on: null,
    remark: blankToNull(childText(entry, 'remarks')),
    entity_id: blankToNull(childText(entry, 'uid')),
    list_generated_at: generatedAt,
  };
  for (const imo of imoNumbers) {
    addVesselRow(rowsByImo, { imo, ...shared });
  }
}
