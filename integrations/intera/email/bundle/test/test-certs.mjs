// Ephemeral X.509 v3 ECDSA (P-256) certificate generator for loopback TLS tests.
// Uses only Node's built-in `node:crypto` — no external openssl binary or static
// key fixtures committed in the repository.
import crypto from 'node:crypto';

// OIDs
const OID_ECDSA_SHA256 = '1.2.840.10045.4.3.2';
const OID_COMMON_NAME = '2.5.4.3';
const OID_BASIC_CONSTRAINTS = '2.5.29.19';
const OID_KEY_USAGE = '2.5.29.15';
const OID_EXT_KEY_USAGE = '2.5.29.37';
const OID_SERVER_AUTH = '1.3.6.1.5.5.7.3.1';
const OID_SUBJECT_ALT_NAME = '2.5.29.17';

/** Generates an ephemeral CA and signed leaf certificates for TLS tests. */
export function createTestPki() {
  const now = Date.now();
  const validFrom = new Date(now - 60 * 60 * 1000);
  const validTo = new Date(now + 24 * 60 * 60 * 1000);

  const caKeys = generateEcKeys();
  const caCertPem = signCertificate({
    subjectCn: 'INTERA Test Root CA',
    issuerCn: 'INTERA Test Root CA',
    publicKeyDer: caKeys.publicKeyDer,
    signingKey: caKeys.privateKey,
    notBefore: validFrom,
    notAfter: validTo,
    isCa: true,
  });

  const validServerKeys = generateEcKeys();
  const validServerCertPem = signCertificate({
    subjectCn: 'localhost',
    issuerCn: 'INTERA Test Root CA',
    publicKeyDer: validServerKeys.publicKeyDer,
    signingKey: caKeys.privateKey,
    notBefore: validFrom,
    notAfter: validTo,
    isCa: false,
    dnsNames: ['localhost'],
    ipv4Addresses: ['127.0.0.1'],
  });

  const wrongHostKeys = generateEcKeys();
  const wrongHostCertPem = signCertificate({
    subjectCn: 'other.example.test',
    issuerCn: 'INTERA Test Root CA',
    publicKeyDer: wrongHostKeys.publicKeyDer,
    signingKey: caKeys.privateKey,
    notBefore: validFrom,
    notAfter: validTo,
    isCa: false,
    dnsNames: ['other.example.test'],
  });

  const expiredKeys = generateEcKeys();
  const expiredCertPem = signCertificate({
    subjectCn: 'localhost',
    issuerCn: 'INTERA Test Root CA',
    publicKeyDer: expiredKeys.publicKeyDer,
    signingKey: caKeys.privateKey,
    notBefore: new Date(Date.UTC(2020, 0, 1, 0, 0, 0)),
    notAfter: new Date(Date.UTC(2020, 0, 2, 0, 0, 0)),
    isCa: false,
    dnsNames: ['localhost'],
    ipv4Addresses: ['127.0.0.1'],
  });

  const untrustedKeys = generateEcKeys();
  const untrustedCertPem = signCertificate({
    subjectCn: 'localhost',
    issuerCn: 'Untrusted Self-Signed CA',
    publicKeyDer: untrustedKeys.publicKeyDer,
    signingKey: untrustedKeys.privateKey,
    notBefore: validFrom,
    notAfter: validTo,
    isCa: false,
    dnsNames: ['localhost'],
    ipv4Addresses: ['127.0.0.1'],
  });

  return {
    caCertPem,
    validServer: { key: validServerKeys.privateKeyPem, cert: validServerCertPem },
    wrongHostServer: { key: wrongHostKeys.privateKeyPem, cert: wrongHostCertPem },
    expiredServer: { key: expiredKeys.privateKeyPem, cert: expiredCertPem },
    untrustedServer: { key: untrustedKeys.privateKeyPem, cert: untrustedCertPem },
  };
}

function generateEcKeys() {
  const { publicKey, privateKey } = crypto.generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
  });
  return {
    privateKey,
    privateKeyPem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString(),
    publicKeyDer: publicKey.export({ type: 'spki', format: 'der' }),
  };
}

function signCertificate({
  subjectCn,
  issuerCn,
  publicKeyDer,
  signingKey,
  notBefore,
  notAfter,
  isCa,
  dnsNames = [],
  ipv4Addresses = [],
}) {
  const serialBytes = crypto.randomBytes(8);
  serialBytes[0] &= 0x7f; // positive INTEGER
  if (serialBytes[0] === 0) serialBytes[0] = 1;

  const sigAlg = derSequence([derOid(OID_ECDSA_SHA256)]);

  const extensions = [];
  if (isCa) {
    extensions.push(
      derExtension(OID_BASIC_CONSTRAINTS, true, derSequence([derBoolean(true)])),
      // keyCertSign (bit 5) + cRLSign (bit 6) => 0x06, 1 unused bit
      derExtension(OID_KEY_USAGE, true, derBitString(Buffer.from([0x06]), 1)),
    );
  } else {
    extensions.push(
      derExtension(OID_BASIC_CONSTRAINTS, true, derSequence([])),
      // digitalSignature (bit 0) => 0x80, 7 unused bits
      derExtension(OID_KEY_USAGE, true, derBitString(Buffer.from([0x80]), 7)),
      derExtension(
        OID_EXT_KEY_USAGE,
        false,
        derSequence([derOid(OID_SERVER_AUTH)]),
      ),
    );
    const sanEntries = [
      ...dnsNames.map((dns) => derPrimitive(0x82, Buffer.from(dns, 'ascii'))),
      ...ipv4Addresses.map((ip) =>
        derPrimitive(0x87, Buffer.from(ip.split('.').map(Number))),
      ),
    ];
    if (sanEntries.length > 0) {
      extensions.push(
        derExtension(OID_SUBJECT_ALT_NAME, false, derSequence(sanEntries)),
      );
    }
  }

  const tbsCertificate = derSequence([
    derExplicit(0, derInteger(Buffer.from([2]))), // v3
    derInteger(serialBytes),
    sigAlg,
    derName(issuerCn),
    derSequence([derUtcTime(notBefore), derUtcTime(notAfter)]),
    derName(subjectCn),
    publicKeyDer,
    derExplicit(3, derSequence(extensions)),
  ]);

  const signature = crypto.sign('sha256', tbsCertificate, signingKey);
  const certDer = derSequence([
    tbsCertificate,
    sigAlg,
    derBitString(signature, 0),
  ]);

  const b64 = certDer.toString('base64');
  const wrapped = b64.match(/.{1,64}/g).join('\n');
  return `-----BEGIN CERTIFICATE-----\n${wrapped}\n-----END CERTIFICATE-----\n`;
}

function derLength(length) {
  if (length < 0x80) return Buffer.from([length]);
  const bytes = [];
  let remaining = length;
  while (remaining > 0) {
    bytes.unshift(remaining & 0xff);
    remaining >>= 8;
  }
  return Buffer.from([0x80 | bytes.length, ...bytes]);
}

function derTag(tag, content) {
  return Buffer.concat([Buffer.from([tag]), derLength(content.length), content]);
}

function derPrimitive(tag, content) {
  return derTag(tag, content);
}

function derSequence(items) {
  return derTag(0x30, Buffer.concat(items));
}

function derSet(items) {
  return derTag(0x31, Buffer.concat(items));
}

function derExplicit(tagNumber, content) {
  return derTag(0xa0 | tagNumber, content);
}

function derBoolean(value) {
  return derTag(0x01, Buffer.from([value ? 0xff : 0x00]));
}

function derInteger(bytes) {
  const needsPad = bytes[0] >= 0x80;
  return derTag(0x02, needsPad ? Buffer.concat([Buffer.from([0x00]), bytes]) : bytes);
}

function derBitString(bytes, unusedBits = 0) {
  return derTag(0x03, Buffer.concat([Buffer.from([unusedBits]), bytes]));
}

function derOctetString(bytes) {
  return derTag(0x04, bytes);
}

function derUtf8String(text) {
  return derTag(0x0c, Buffer.from(text, 'utf8'));
}

function derOid(oid) {
  const parts = oid.split('.').map(Number);
  const out = [parts[0] * 40 + parts[1]];
  for (let i = 2; i < parts.length; i += 1) {
    let val = parts[i];
    const encoded = [val & 0x7f];
    val >>= 7;
    while (val > 0) {
      encoded.unshift((val & 0x7f) | 0x80);
      val >>= 7;
    }
    out.push(...encoded);
  }
  return derTag(0x06, Buffer.from(out));
}

function derUtcTime(date) {
  const yy = String(date.getUTCFullYear() % 100).padStart(2, '0');
  const mm = String(date.getUTCMonth() + 1).padStart(2, '0');
  const dd = String(date.getUTCDate()).padStart(2, '0');
  const hh = String(date.getUTCHours()).padStart(2, '0');
  const mi = String(date.getUTCMinutes()).padStart(2, '0');
  const ss = String(date.getUTCSeconds()).padStart(2, '0');
  return derTag(0x17, Buffer.from(`${yy}${mm}${dd}${hh}${mi}${ss}Z`, 'ascii'));
}

function derName(cn) {
  return derSequence([derSet([derSequence([derOid(OID_COMMON_NAME), derUtf8String(cn)])])]);
}

function derExtension(oid, critical, valueDer) {
  const items = [derOid(oid)];
  if (critical) items.push(derBoolean(true));
  items.push(derOctetString(valueDer));
  return derSequence(items);
}
