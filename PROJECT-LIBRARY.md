# Sharing Studio projects

Use **File → Project library…** for versioned scenario files. You can exchange files directly or use a shared drive mounted on your computer. Studio writes only when you choose a destination and save a version. It does not sync projects or publish them to the web server.

## Create a version

1. Optionally select **Choose folder…** and pick the local or shared directory. This requests read access. You can skip this to download a file.
2. Enter an optional label of up to 100 characters. Review the scope. The default keeps scenario and spacecraft names, orbit inputs and force settings. It omits locations, sampled trajectories, analyses and views. Choose **Include private data and full scenario** to share the complete Studio export, including any private locations, observations, trajectory samples, frozen results and workspace settings.
3. Select **Preview new version**. Check the dates, object counts, filename and scope. The preview freezes the scenario at that instant. Preview again to capture later edits.
4. Select **Download version** or **Save new version in** the selected directory. A folder save requests write access if necessary, checks for a filename collision and verifies the bytes after writing. The library refuses to replace an existing revision.

The project name appears in the filename. Names and labels are visible even in orbit-only exports. Anyone with the file can read its contents. Use a folder with appropriate access controls. Keep any original observations, environmental archives, scripts and other external dependencies separately for reproducibility.

## Open a version

**Choose folder…** lists only `*.ofstudio.json` files directly in the selected folder. **Refresh** picks up versions saved by others. **Disconnect** drops the directory from the library. Studio does not persist directory handles. **Choose project files…** works for both versioned files and ordinary scenario JSON, including on phones and plain HTTP home-network connections. Direct folder access requires a compatible browser in a secure context such as localhost or HTTPS. See the [directory picker](https://developer.mozilla.org/en-US/docs/Web/API/Window/showDirectoryPicker) and [file-system permissions](https://developer.mozilla.org/en-US/docs/Web/API/FileSystemHandle/requestPermission).

Select a file to validate it and review its details. **Open as new local project** imports a fresh local copy with a new project ID. To share changes, preview another version. In the same Studio session the next export from the imported project records the source revision ID. Collaborators can branch independently. Reconciling their edits is manual.

For [paired clients](AUTOMATION-ARTIFACTS.md#save-and-reopen-studio-versions), `of_portable` keeps named versions in the isolated session. Exchange a single file with `exportVersion` or `importVersion`. The operator retains control of the browser library and local folders.

## Format and limits

The former 32 MiB limit is removed. For larger projects see [Portable projects](PORTABLE-PROJECTS.md). Each file contains ordinary Studio scenario JSON plus a `revision` object with version 1 metadata, a random ID, UTC creation time, label, scope and optional parent. Studio includes and verifies a SHA-256 checksum of the compact JSON with the checksum field omitted. It uses the bundled implementation when Web Crypto is unavailable. A mismatch blocks import. Older files without a checksum are marked **No integrity hash**. A checksum helps detect accidental changes and gives no assurance about the author's identity. Only open trusted projects.
