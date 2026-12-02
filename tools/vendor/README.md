# Toolchain source fixes

These packages retain every upstream file and license. The shared packer verifies
the official npm release's pinned SHA-512 before applying a tracked source patch;
provenance records the patch and output archive integrity.

## Native archive tooling

The local `node-gyp` package is upstream 13.1.0 with the reviewed
`node-gyp-tar8.patch` applied. All upstream files and licenses are retained,
including the MIT license and the bundled GYP/packaging licenses.

The patch migrates downloaded header extraction to tar 8's async `input` API.
It does not emulate tar 7's removed Node stream API. Local archive extraction,
header filtering, compressed-byte checksums and installation rollback remain
the upstream implementation.

This is required because the current released native-build tooling still uses
tar 7, while GHSA-7c32-79xj-j3jp is fixed only by tar 8.0.2 or newer. The root
dependency overrides ensure Firebase tooling and native builds use the actual
patched archive implementation. Audit gates and install scripts stay enabled.
Node 24.15.0 or newer in the Node 24 line is required by the build toolchain.

After installing dependencies, rebuild the archive with:

```powershell
npm run tooling:rebuild-node-gyp
```

The command downloads the official npm release, checks its pinned SHA-512,
applies the source patch and packs the result. The provenance JSON records both
the reviewed source integrity and resulting archive integrity. Native archive
integration tests exercise real local and streamed header installation and
reject an invalid checksum.

When upstream releases this API migration, replace the local archive with that
release and remove its patch/provenance and now-obsolete override. Retain the
shared packer while another source fix still uses it.

## Storage emulator upload conditions

The local `firebase-tools` package is upstream 15.37.0 with
`firebase-tools-generation.patch` applied. The MIT license and all 1,015 upstream
files are retained. The change fixes the emulator implementation itself, not the
application, SDK, tests or their integrity checks.

The GCS upload endpoint validates and retains `ifGenerationMatch` for media,
multipart and resumable uploads. The storage layer rechecks the current generation
after asynchronous authorization, immediately before its synchronous file/map
publication. A failed create-only or stale-generation condition discards only the
staged upload and returns HTTP 412 without replacing the existing bytes or
generation. Resumable sessions retain the condition captured at initialization.
Unconditional uploads preserve upstream behavior.

Rebuild with:

```powershell
npm run tooling:rebuild-firebase-tools
```

Real emulator/SDK regressions exercise create-only refusal, matching/stale
replacement, competing writers and delayed identical staging. Conditional
deletion and other GCS preconditions are not added by this patch; separately
approved real-service proofs remain necessary.

When an upstream release implements these upload conditions atomically, replace
the archive with that release and remove the now-obsolete patch/provenance.
