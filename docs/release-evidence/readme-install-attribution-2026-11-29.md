# README installation link: development evidence

The README links to the website installation walkthrough with UTM parameters for the
GitHub README. npm includes the README in the package.

## Development candidate

- Source: clean commit `2cd27a788e16ce1eb9ef1c391b416189563d1871`.
- Archive: `agents-can-communicate-0.16.0.tgz`, 681,298 bytes, 401 files.
- SHA-256: `542f3d39d91958335525622ed23f2ba9864a652e27d64c4d0e7355cdb7866470`.
- The exact archive passed `scripts/verify-package.mjs` on macOS with Node 24.22.2
  and a PATH containing Node and system utilities. This covers archive contents, installation,
  doctor, a non-Git workspace and the Kimi integration install and uninstall.

One run with local clients on PATH observed an Antigravity updater file appear in the
temporary client home during the second uninstall check. The passing run used an isolated PATH.
This record covers a documentation change and package verification. The 0.16.0 release
candidate has its own [evidence](v0.16.0.md).
