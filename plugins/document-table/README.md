# Document Table

Ask every document the same questions. You get a table with one line per document and one column per question, and the exact words in the document behind every answer. For anyone with a stack of contracts, invoices or reports who would otherwise open them one at a time and type into a spreadsheet.

![A table of supplier agreements, with one answer open beside the words it came from](screenshot.png)

## Try it in two minutes

It needs a Workstation that has the shared screen parts (`@flow-state-dev/workstation/plugin-ui`).

1. Pack it: `pnpm --filter @flow-state-dev/workstation exec tsx cli/bin.ts pack ../../plugins/document-table --out /tmp`
2. In Workstation, open **Plugins** on the left rail, press **Install plugin**, add `/tmp/document-table-1.0.0.fsd-plugin`, approve it and restart.
3. Open **Document Table** on the left rail and press **Open a sample**. It needs no model key.
4. Press **Check 5 marked**. The first of them opens beside its document, at the words it came from. Press Enter if it's right, and the next one comes.
5. With a key for your team's model: press **New table**, drop in your own files, and ask the questions it suggests or your own.

## How far to trust an answer

- The app looks up the quoted words in your document. If they aren't there, the answer is marked.
- An answer is also marked when a date or amount was worked out rather than quoted, when a date like 03/04/2026 can be read two ways, when two passages disagree, when something close was found but not the answer, or when a page is a scan.
- An unmarked answer can still be wrong. The table always says how many answers you have checked, and so does the export.
- What you checked or corrected stays on record. If the document, the question or a new reading says something else, the answer is marked for another look and shows what you had.
- "Not stated" is an answer too. Search the document from the same place to make sure.

Add a file with the same name to replace a document. Only that line is read again.

## Ask about your documents in a conversation

Ask Chief of Staff "when does the Northwind agreement end?" or "which supplier costs the most?". It puts the question to this plugin's own teammate and answers from your tables.

- **The answer is what the table holds**, put in words by code: the answer, the words behind it, and whether you checked it, a model read it, or it is doubtful. Name the document or use the words of a question, since that is how it is found.
- The made-up sample is used only while you have no table of your own.
- **It reads no document and changes nothing.** Adding documents, asking new questions and checking stay with you, on the page.
- **You don't see this teammate in your list.** Everything you do yourself is on the page.
- The answers and quotes it gives go to the model of the teammate who asked. They are marked as words from a file, not yours. A mark lowers the risk that a model follows a request planted in a document. It doesn't rule it out.

## What it reads

PDF, Word (.docx), and text files: up to 50 documents and 20 questions in a table. A PDF can be 20 MB and 100 pages, and no document can hold more than 200 KB of words. A scanned page has no words to read, and the table says so. A scan with a few typed words of its own on it isn't always noticed, so look through signed amendments yourself. From a Word file, headers, footers, pictures and automatic clause numbers are left out.

The words in your documents go to your team's model, which the screen names where you add them. Choose it under **Models** in Settings. The model has no tools, so nothing written in a document can make it act.

## Remove it

Remove it on the **Plugins** page. Your tables stay in Workstation's database until you delete them, so delete them first if you want them gone.

Workstation keeps each PDF you add, so you can open it at the page an answer came from. Of a Word or text file it keeps the words. Deleting a document or its table deletes them too. One thing stays: Workstation keeps a record of every model call in its own database, and that record holds the words that were sent.
