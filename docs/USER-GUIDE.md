# PDF Toolkit - user guide

PDF Toolkit merges, compresses and rotates PDF files on your own PC. It works offline: no file is uploaded anywhere and the app makes no network connection.

## Install and start

1. Extract `PDFToolkit.zip` to any folder, for example `C:\Tools\PDFToolkit`. Keep `pdftoolkit.exe` and the `qpdf` folder together.
2. Double-click `pdftoolkit.exe`. Nothing is installed; to remove the app, delete the folder.

Requirements: Windows 11 (the WebView2 runtime it needs is part of Windows). The built-in web view keeps its profile (cache, settings) in `%LOCALAPPDATA%\PDFToolkit`; your PDFs are never copied there.

The first start may show a Windows SmartScreen notice because the app is not code-signed: choose **More info > Run anyway**.

## The three tools

Add files with the button in each tool or by dragging them from Explorer into the window. Your original files are never changed: every tool writes a new file, and choosing an input file as the output is refused.

### Merge

1. Add two or more PDFs. Every page appears as a thumbnail; the coloured dot shows which file it came from.
2. Put the pages in the order you want: drag a page, or click it and press **Alt + Left / Right**.
3. Optional: turn a page with the rotate button on it (or **R**), remove it with the cross (or **Delete**). The cross on a file chip removes all pages of that file.
4. **Merge and save...** asks for the name of the new file.

### Compress

1. Add one or more PDFs and pick a level:
   - **Light** - print quality (images at 200 dpi)
   - **Balanced** - recommended (150 dpi)
   - **Strong** - smallest, for e-mail (110 dpi)
2. **Compress...** asks where to save. With several files you choose a folder once and each result is saved as `<name>-compressed.pdf`; an existing file is never overwritten (a number is added).

Text and vector drawings stay sharp at every level; only images are reduced. If a file cannot be made at least 2% smaller it is reported as **Already small** and no file is written. **Cancel** stops the run; files already finished are kept.

### Rotate

1. Open one PDF.
2. Select pages by clicking them (Shift-click for a range), or use **All / Portrait / Landscape / None**.
3. Turn the selection with **Left**, **Right** or **180 deg**. Nothing is written until you press **Save as...**.

Rotation is lossless: page content is not re-encoded.

## Keyboard

| Keys | Action |
|---|---|
| Tab / Shift+Tab | move between controls; the page grid is one stop |
| Arrow keys, Home, End | move between pages in the grid, or between the Merge / Compress / Rotate tabs |
| Alt + Left / Right | Merge: move the focused page |
| R, Delete | Merge: rotate / remove the focused page |
| Space or Enter (Shift to extend) | Rotate: select the focused page |
| Esc | close the password prompt (skips that file) |

## Good to know

- **Password-protected PDFs**: the app asks for the password when you add the file. The new file is saved **without** a password.
- **Digital signatures** become invalid in the new file, as with any tool that rewrites a PDF. Keep the signed original.
- **Bookmarks (outline)** are not carried over when merging. Links inside a page and form fields are kept.
- **Damaged files**: files with small defects are repaired and a note is shown; files that cannot be read are reported and skipped.
- **Very large files** work, but thumbnails of pages you have not scrolled to are drawn only when they come into view.

## Problems

| Message | What to do |
|---|---|
| The bundled qpdf was not found | The `qpdf` folder must sit next to `pdftoolkit.exe`. Extract the zip again. |
| The file could not be written there | The folder is read-only or the target file is open in another program. Choose another place or close the file. |
| Choose a different file name | The name you picked is one of the input files. Originals are never overwritten. |
| This file is damaged or is not a PDF | The file cannot be read. Try opening it in a PDF viewer and printing it to a new PDF. |

Third-party software and licences: see the `licenses` folder.
