# Questionnaires

Answers security reviews, tenders and grant forms from what you already approved.

![A 24-question security review: the question, the drafted answer and the sentence it rests on](screenshot.png)

## What it does

- **Load** an Excel or CSV file, or paste cells. It finds the question, Yes/No and answer columns on every sheet, and leaves out sheets with no place for answers.
- **Known questions fill themselves**, in the words you approved. Numbering, capitals and punctuation don't matter; any other difference does. Under another heading, the same words ask you first, since they may be about something else.
- **Near ones ask.** You see your library's question beside the customer's, and say whether it's the same.
- **The rest are drafted** from your documents, each with the exact sentence it rests on. A draft whose quote isn't in the document is thrown away. Numbers and words like "all" that the quote doesn't have are pointed out.
- **What nobody wrote down** stays blank, with what to find out.
- **Send back the customer's own Excel file**, with your answers in its answer cells. Its formulas, drop-downs, colours and other sheets stay as they were. Before you download, it lists what the file still needs: unapproved answers, an empty Yes/No cell, a Yes or No with no comment, an answer the form's drop-down doesn't offer, questions you took off, sheets you left out. Pasting the answers beside the questions, or a CSV, works too. It says how many aren't approved, and leaves those blank.

Approved answers join the library with an owner, a source and a review date. One past its date, or whose source sentence has left the document, stops filling forms until you say it's still right. When an answer changes, you see which sent questionnaires used the old one.

Nothing is approved without you, except a question you have already approved an answer to, word for word.

## Try it in two minutes

1. Open **Questionnaires** and press **Show me a sample**.
2. Open **Vendor security review**. Choose **How often do you test your backups?** The draft says "all of them"; the policy doesn't, and it says so.
3. Fix the words and press **Approve**, or Ctrl/⌘ and Enter. It moves on to the next.
4. Press **Copy or download**, then **Copy both columns**.
5. Press **Remove sample**.

For your own: add your security policy under **Documents**, load a finished questionnaire under **Library**, then load a new one.

A teammate's reply can be an answer too: while a question is open, the clipboard above each reply is **Use as an answer**. It arrives as a draft.

Your team can ask too. Ask Chief of Staff "Do we encrypt backups?" and it gets the answer you approved, in your words, from this plugin's own teammate. When you never answered that question, it gets the closest ones to compare, or hears that there is none. The teammate isn't on your list, and it can't change or approve anything.

## Good to know

- Looking for answers sends the questions, your library and your documents to the model your team runs on, the one chosen in **Settings**.
- Documents can be Word, PDF, Markdown or text. Scanned PDFs have no text to read. A questionnaire that is a Word or PDF file has to be pasted, one question a line.
- An Excel file over 4 MB can be read but not written into. When a filled-in file has formulas, Excel works them out again as it opens.
- When a teammate asks for an answer, no model looks it up, but the answer goes to the model that teammate runs on.
- It doesn't fill in web portals or send anything.
- The library is yours alone. Colleagues' names on answers are only words.
