# Read & Answer (Safari web app prototype)

`index.html` is the whole app in one file (Claude SDK and Word reader bundled in, no outside downloads).

## How it works
1. Paste a Claude API key once (stored only on the phone).
2. Choose reference files: PDFs, Word (.docx), text/markdown/CSV, photos. They stay saved on the phone until you tap Clear.
3. Take a photo of the printed question (or type it).
4. Claude (Opus 5.5) reads the question and answers only from the reference files, naming the file and page it used. If the files don't cover it, it says so.

## What you need
- A Claude API key: console.anthropic.com → API Keys. Pay as you go.
- The file hosted at an https address so Safari can open it (e.g. GitHub Pages or Netlify). Then Safari → Share → Add to Home Screen.

## Limits
- All reference files are sent with each question, up to about 30 MB total. They are cached for a few minutes, so follow-up questions are cheaper.
- iPhone Safari can't pick a whole folder; select all files inside it.

## Rebuilding
`source/app.js` + `source/shell.html`: `npm i @anthropic-ai/sdk mammoth esbuild`, then
`npx esbuild app.js --bundle --format=esm --platform=browser --target=safari16 --minify --outfile=app.bundle.js` and paste the bundle into the `/*BUNDLE*/` spot of shell.html.
