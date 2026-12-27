# electron-patcher

A Windows CLI for extracting and patching Electron applications that package
their application code in `resources\app.asar`.

## Features

- Extract an Electron app's `app.asar` archive.
- Rebuild `app.asar` from an extracted app directory.
- Update the executable's embedded ASAR integrity hash after rebuilding.
- Update only the integrity hash without rebuilding the archive.

## Requirements

- Windows

## Download

Download `electron-patcher.exe` from the
[latest GitHub Release](https://github.com/danthekidd/electron-patcher/releases/latest)
and save it somewhere convenient. The executable includes Node.js, so you do
not need to install Node.js or npm to use it.

## Usage

Open PowerShell in the folder containing `electron-patcher.exe`. The examples
below use `.\electron-patcher.exe`; if it is elsewhere, use its full path.
Quote paths that contain spaces.

### Extract an app

By default, this extracts `resources\app.asar` next to the executable into a
`resources\app` directory:

```powershell
.\electron-patcher.exe extract "C:\path\to\App.exe"
```

To choose a different output directory, pass it as the second argument:

```powershell
.\electron-patcher.exe extract "C:\path\to\App.exe" "D:\work\App-source"
```

Relative output paths are resolved from the current working directory. The
output directory is created if needed.

You can also pass the app directory or the `app.asar` file directly.

### Edit and repack the app

Make your changes in the extracted app directory, then pass that directory to
`patch`. The command rebuilds `app.asar` and updates the integrity hash in the
specified executable:

```powershell
.\electron-patcher.exe patch "C:\path\to\App.exe" "C:\path\to\resources\app"
```

### Update only the integrity hash

Omit the patch directory to leave the existing `app.asar` untouched and update
the executable's hash from that archive:

```powershell
.\electron-patcher.exe patch "C:\path\to\App.exe"
```

The patch command modifies only the executable path you provide. It does not
search for or update other `.exe` files in the app directory.

## Build from source

```sh
npm install
npm run build
npm run build:exe
```

The standalone executable is written to `dist\electron-patcher.exe`.

## ASAR integrity hash

Electron's embedded ASAR integrity value is the SHA-256 hash of the archive's
header JSON, not a hash of the complete `app.asar` file. This tool calculates it
from `@electron/asar`'s `getRawHeader()` result.

## Before patching

- Close the Electron app before modifying its files.
- Back up the executable and `resources\app.asar` first.
- Modifying an executable can invalidate its digital signature, and application
  updates may replace your changes.

## Credits

- [@electron/asar](https://github.com/electron/asar) for ASAR archive support.
- GitHub Copilot for help with development.
