# Document Table

Ask every document the same questions. You get a table with one line per document and one column per question, and the exact words in the document behind every answer. For anyone with a stack of contracts, invoices or reports who would otherwise open them one at a time and type into a spreadsheet.

![A table of supplier agreements, with one answer open beside the words it came from](screenshot.png)

## Try it in two minutes

1. Pack it: `pnpm --filter @flow-state-dev/teammates exec tsx cli/bin.ts pack ../../plugins/document-table --out /tmp`
2. In Teammates, open **Settings → Plugins**, add `/tmp/document-table-1.0.0.fsd-plugin`, approve it and restart.
3. Open **Document Table**, on the left rail or in the sidebar, and press **Open a sample**. It needs no model key.
4. Press **Check answers**. The first answer opens beside its document, at the words it came from. Press Enter if it's right, and the next one comes.
5. With a key for GPT-6 Luna, Claude Haiku 5.5 or Gemini 3.8 Flash: press **New table**, drop in your own files, and ask the questions it suggests or your own.

## How far to trust an answer

- The app looks up the quoted words in your document. If they aren't there, the answer is marked.
- An answer is also marked when a date or amount was worked out rather than quoted, when two passages disagree, when something close was found but not the answer, or when a page is a scan.
- An unmarked answer can still be wrong. The table always says how many answers you have checked, and so does the export.
- Your own answer is never overwritten. If the document or the question changes, the answer is marked for another look and shows what you had.

Add a file with the same name to replace a document. Only that line is read again.

## What it reads

PDF, Word (.docx), and text files: up to 50 documents and 20 questions in a table, 20 MB and 100 PDF pages each. A scanned page has no words to read, and the table says so. Headers, footers and pictures in Word files are left out.

The text of your documents goes to the model named on the screen where you add them. The model has no tools, so nothing written in a document can make it act. Set `TEAMMATES_MODEL` to choose the model.

## Remove it

**Settings → Plugins → Remove**. Delete your tables first if you want their documents gone too.
