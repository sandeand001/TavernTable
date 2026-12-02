# Native archive tooling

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
release and remove the patch, packer and now-obsolete override.
