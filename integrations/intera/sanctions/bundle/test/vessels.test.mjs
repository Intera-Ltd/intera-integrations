import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, it } from 'node:test';

const require = createRequire(import.meta.url);
const { bundle, readOfacVessels, readUkVessels } = require('./dist/harness.cjs');

// Excerpts of the real 2026-12-02 files: a few entries kept verbatim.
const OFAC_XML = readFileSync(new URL('./fixtures/ofac-sdn-excerpt.xml', import.meta.url), 'utf8');
const UK_XML = readFileSync(new URL('./fixtures/uk-sanctions-list-excerpt.xml', import.meta.url), 'utf8');

let calls;
let files;
let seq = 0;
const realFetch = globalThis.fetch;

const vesselSource = () => bundle.dataSources.find((s) => s.id === 'sanctioned_vessels');

/** Instance config with fresh addresses, so no test reads another's cached copy. */
function freshConfig() {
  seq += 1;
  return {
    ofac_list_url: `https://ofac.example.test/sdn-${seq}.xml`,
    uk_list_url: `https://uk.example.test/uk-${seq}.xml`,
  };
}

const context = (config) => ({ userId: 'u1', roles: ['admin'], config });
const byImo = (imo) => ({ filter: { type: 'condition', field: 'imo', operator: '=', value: imo } });

beforeEach(() => {
  calls = [];
  files = { 'ofac.example.test': OFAC_XML, 'uk.example.test': UK_XML };
  globalThis.fetch = async (url) => {
    calls.push(String(url));
    const body = files[new URL(String(url)).host];
    return body === undefined
      ? new Response('not found', { status: 404 })
      : new Response(body, { status: 200 });
  };
});

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe('OFAC SDN vessels', () => {
  it('reads one row per IMO number of Vessel entries only', () => {
    const list = readOfacVessels(OFAC_XML);
    assert.equal(list.generatedAt, '2026-12-02');
    // EBANO, MAR AZUL (no IMO number) and HAPPINESS I are vessels; the airline
    // and CHONGBONG SHIPPING (an IMO company number) are not.
    assert.equal(list.entityCount, 3);
    assert.deepEqual(list.rows.map((row) => row.imo), ['7406784', '9212905']);

    const happiness = list.rows[1];
    assert.deepEqual(happiness, {
      imo: '9212905',
      list_source: 'OFAC',
      vessel_name: 'HAPPINESS I',
      other_names: 'HENGAM; LOYAL; TULAR; HAPPINESS',
      flag: 'Iran',
      vessel_type: 'Crude Oil Tanker',
      programme: 'IRAN; SDGT',
      listed_on: null,
      remark: '(Linked To: NATIONAL IRANIAN TANKER COMPANY; Linked To: HOKOUL SAL OFFSHORE)',
      entity_id: '15055',
      list_generated_at: '2026-12-02',
    });
  });

  it('rejects a file that is not the SDN export', () => {
    assert.throws(() => readOfacVessels('<html><body>Down</body></html>'), /expected <sdnList>/);
    assert.throws(() => readOfacVessels('<html><head><meta></head>'), /not well-formed XML/);
  });
});

describe('UK Sanctions List ships', () => {
  it('reads ships only and collapses an IMO number repeated within a designation', () => {
    const list = readUkVessels(UK_XML);
    assert.equal(list.generatedAt, '2026-12-02');
    // Petrel 8, Min Ning De You 078 (no IMO number) and NANDA DEVI; the
    // Afghan money exchange is an entity.
    assert.equal(list.entityCount, 3);
    assert.deepEqual(list.rows.map((row) => row.imo), ['9562233', '9274434']);

    const nandaDevi = list.rows[1];
    assert.equal(nandaDevi.vessel_name, 'NANDA DEVI');
    assert.equal(nandaDevi.flag, 'Gabon');
    assert.equal(nandaDevi.vessel_type, 'Oil Tanker');
    assert.equal(nandaDevi.listed_on, '2024-11-25');
    assert.equal(nandaDevi.entity_id, 'RUS2330');
    assert.equal(nandaDevi.programme, 'The Russia (Sanctions) (EU Exit) Regulations 2019');
    assert.match(nandaDevi.remark, /^Sanctions imposed: /);

    const petrel = list.rows[0];
    assert.equal(petrel.vessel_name, 'Petrel 8');
    assert.equal(petrel.other_names, 'Jal Vahini; Jal_Vahini; Tian Tai 36');
    assert.equal(petrel.listed_on, '2017-10-03');
  });

  it('merges two designations of one IMO number into one row', () => {
    const original = UK_XML.split('  <Designation>').find((part) => part.includes('RUS2330'));
    const designation = `  <Designation>${original}`
      .replace('RUS2330', 'RUS9999')
      .replace('<DateDesignated>25/11/2024<', '<DateDesignated>01/01/2024<')
      .replace('</Designations>', '');
    const list = readUkVessels(UK_XML.replace('</Designations>', `${designation}</Designations>`));

    const rows = list.rows.filter((row) => row.imo === '9274434');
    assert.equal(rows.length, 1);
    assert.equal(rows[0].entity_id, 'RUS2330; RUS9999');
    assert.equal(rows[0].listed_on, '2024-01-01');
    assert.equal(list.entityCount, 4);
  });
});

describe('sanctioned_vessels data source', () => {
  it('is in the catalog with imo and list_source as the record key', () => {
    const source = vesselSource();
    assert.ok(source);
    assert.deepEqual(
      source.fields.filter((field) => field.identity).map((field) => field.name),
      ['imo', 'list_source'],
    );
  });

  it('serves the rows of both lists, and one IMO number on both as two rows', async () => {
    files['uk.example.test'] = UK_XML.replace('IMO9562233', 'IMO9212905');
    const config = freshConfig();

    const all = await vesselSource().getData({}, context(config));
    assert.equal(all.length, 4);

    const both = await vesselSource().getData(byImo('9212905'), context(config));
    assert.deepEqual(both.map((row) => row.list_source).sort(), ['OFAC', 'UK']);
    assert.equal(calls.length, 2);
  });

  it('fails the query when one list cannot be downloaded', async () => {
    delete files['uk.example.test'];
    await assert.rejects(vesselSource().getData({}, context(freshConfig())), /HTTP 404/);
  });

  it('reports every list in testConnection', async () => {
    const config = freshConfig();
    files['eu.example.test'] = `<?xml version="1.0"?>
<export generationDate="2026-12-01T00:00:00Z">
  <sanctionEntity logicalId="1" designationDate="2026-01-10">
    <subjectType code="enterprise" />
    <nameAlias logicalId="2" wholeName="Example Ltd" strong="true" />
  </sanctionEntity>
</export>`;
    const result = await bundle.testConnection({
      config: { ...config, eu_list_url: `https://eu.example.test/eu-${seq}.xml` },
      instanceId: null,
      instanceSlug: null,
    });
    assert.match(result.detail, /OFAC SDN vessels: 3 subjects, 2 IMO numbers, generated 2026-12-02/);
    assert.match(result.detail, /UK Sanctions List ships: 3 subjects, 2 IMO numbers, generated 2026-12-02/);
  });
});
