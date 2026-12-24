# Changelog

All notable changes to this integration are documented here. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the
version follows [Semantic Versioning](https://semver.org/).

## [1.0.0] - 2026-12-23

### Added

- First release in the Integration Library (`intera.email`, runtime id
  `email-transport`).
- `email` messaging transport provider with `testTransport` and `sendMessage`
  hooks backed by a zero-dependency Node `node:net` / `node:tls` SMTP client.
- Mandatory TLS 1.2+ transport security (`STARTTLS` on port 587 by default and
  `Implicit TLS` on port 465) with strict certificate verification, no
  plaintext downgrade, and RFC 3207 pipelined-plaintext protection.
- Automatic `AUTH PLAIN` / `AUTH LOGIN` negotiation for Password authentication
  and conditional `visibleWhen` hiding of credentials when `None` (trusted TLS
  relay) is selected.
- Profile email delivery by default (`use_profile_email: true` via Core's
  `recipient.email` context) with optional custom `email_address` override.
- RFC 5322 / RFC 2047 / MIME `multipart/alternative` (`text/plain` +
  inline-styled `text/html`) notification templates with severity accents,
  HTML escaping, header-injection protection, dot-stuffing, and optional
  `Reply-To` and `Open in INTERA` links.
- Stage-aware SMTP error classification (`permanent`, `recipient`, `temporary`),
  Core failure reason codes (including `tls_error`), secret redaction, SVG
  icon, and English/Russian setup guides (`setup.md`, `setup.ru.md`).
