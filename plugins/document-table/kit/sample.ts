/**
 * The sample: six invented supplier agreements, and what GPT-6 Luna answered when it read them.
 * The answers were recorded from a real run on 23 December 2026, its doubts included, not written by hand.
 */
import type { BlockContext } from "@flow-state-dev/core/types";
import { askedOf, type Cell, locate, NO_CELL, type Question } from "../ui/rules";
import { addDocument, addTable, allTables, newId, versionOf } from "./store";

const QUESTIONS: readonly Omit<Question, "id">[] = [{"text": "When does the initial term end?", "kind": "date"}, {"text": "What is the annual fee?", "kind": "amount"}, {"text": "Does it renew automatically?", "kind": "yesno"}, {"text": "How much notice stops the renewal?", "kind": "text"}, {"text": "Which law governs it?", "kind": "text"}];

/** Each document's readings, in the order of the questions. */
const DOCUMENTS: readonly { name: string; readings: readonly { answer: string | null; quote: string; doubt: string }[]; text: string }[] = [
  {
    "name": "Harbour Lane Logistics Ltd",
    "readings": [
      {
        "answer": "2028-02-28",
        "quote": "This Agreement starts on 1 March 2026 (the \"Start Date\") and continues for an initial term ending on 28 February 2028.",
        "doubt": ""
      },
      {
        "answer": "48000 GBP",
        "quote": "The Customer shall pay an annual fee of GBP 48,000, invoiced quarterly in advance.",
        "doubt": ""
      },
      {
        "answer": "Yes",
        "quote": "After the initial term this Agreement renews automatically for successive periods of twelve (12) months unless either party gives at least ninety (90) days' written notice before the end of the then current term.",
        "doubt": ""
      },
      {
        "answer": "At least 90 days' written notice before the end of the then current term",
        "quote": "After the initial term this Agreement renews automatically for successive periods of twelve (12) months unless either party gives at least ninety (90) days' written notice before the end of the then current term.",
        "doubt": ""
      },
      {
        "answer": "England and Wales",
        "quote": "This Agreement is governed by the laws of England and Wales, whose courts have exclusive jurisdiction.",
        "doubt": ""
      }
    ],
    "text": "SERVICE AGREEMENT\n\nbetween\n\nHarbour Lane Logistics Ltd (the \"Supplier\")\n\nand\n\nArdent Foods Group plc (the \"Customer\")\n\n1. Services\nThe Supplier shall provide the services described in Schedule 1 to the Customer with reasonable skill and care.\n\n2. Notices\nNotices under this Agreement must be in writing and sent by courier or by email with confirmation of receipt to the addresses on the signature page.\n\n3. Data protection\nThe Supplier processes personal data only on the documented instructions of the Customer, notifies the Customer of a personal data breach within forty-eight (48) hours of becoming aware of it, and deletes all personal data within thirty (30) days after the end of the Agreement.\n\n4. Service levels\nThe Supplier shall make the Services available at least 99.5% of each calendar month, measured excluding maintenance announced five (5) business days in advance. Where availability falls below that level the Customer may claim a service credit of 2% of the monthly charge for each full 0.5% of shortfall.\n\n5. Force majeure\nNeither party is in breach for delay caused by events beyond its reasonable control. If the delay continues for more than sixty (60) days either party may terminate by giving fourteen (14) days' written notice.\n\n6. Commercial terms\nThis Agreement starts on 1 March 2026 (the \"Start Date\") and continues for an initial term ending on 28 February 2028.\nAfter the initial term this Agreement renews automatically for successive periods of twelve (12) months unless either party gives at least ninety (90) days' written notice before the end of the then current term.\nThe Customer shall pay an annual fee of GBP 48,000, invoiced quarterly in advance.\n\n7. Termination for cause\nEither party may terminate with immediate effect if the other commits a material breach and fails to remedy it within thirty (30) days of written notice, or becomes insolvent.\n\n8. Confidentiality\nEach party shall keep confidential all information of a confidential nature obtained from the other in connection with this Agreement and shall use it only to perform its obligations. This obligation survives for three (3) years after termination and does not apply to information that is public through no fault of the recipient.\n\n9. Entire agreement\nThis Agreement is the entire agreement between the parties and replaces all earlier understandings about its subject matter. Changes are valid only when made in writing and signed by both parties.\n\n10. Payment\nInvoices are payable within thirty (30) days of receipt. Interest accrues on late amounts at 4% a year above the base rate. The Customer may withhold amounts disputed in good faith.\n\n11. Liability\nNeither party excludes liability for death, personal injury or fraud. Subject to that, the total liability of either party in any contract year is limited to 125% of the charges paid or payable in that year. Neither party is liable for loss of profit or indirect loss.\n\n12. Assignment\nNeither party may assign this Agreement without the prior written consent of the other, which shall not be unreasonably withheld, except to an affiliate or to a purchaser of substantially all of its business.\n\n13. Governing law\nThis Agreement is governed by the laws of England and Wales, whose courts have exclusive jurisdiction.\n\nSigned for and on behalf of the parties.\n"
  },
  {
    "name": "Brightwell Security Systems Ltd",
    "readings": [
      {
        "answer": "2026-09-09",
        "quote": "The initial term ends on 9 September 2026.",
        "doubt": ""
      },
      {
        "answer": "21750 GBP",
        "quote": "With effect from 1 March 2026 the annual charge in the clause headed Commercial terms is replaced by GBP 21,750.",
        "doubt": ""
      },
      {
        "answer": "Yes",
        "quote": "This Agreement renews automatically each year unless cancelled in writing at least thirty (30) days before the renewal date.",
        "doubt": ""
      },
      {
        "answer": "45 days",
        "quote": "The notice period for non-renewal is replaced by forty-five (45) days.",
        "doubt": ""
      },
      {
        "answer": "England and Wales",
        "quote": "This Agreement is governed by the laws of England and Wales, whose courts have exclusive jurisdiction.",
        "doubt": ""
      }
    ],
    "text": "SERVICE AGREEMENT\n\nbetween\n\nBrightwell Security Systems Ltd (the \"Supplier\")\n\nand\n\nArdent Foods Group plc (the \"Customer\")\n\n1. Services\nThe Supplier shall provide the services described in Schedule 1 to the Customer with reasonable skill and care.\n\n2. Data protection\nThe Supplier processes personal data only on the documented instructions of the Customer, notifies the Customer of a personal data breach within forty-eight (48) hours of becoming aware of it, and deletes all personal data within thirty (30) days after the end of the Agreement.\n\n3. Assignment\nNeither party may assign this Agreement without the prior written consent of the other, which shall not be unreasonably withheld, except to an affiliate or to a purchaser of substantially all of its business.\n\n4. Confidentiality\nEach party shall keep confidential all information of a confidential nature obtained from the other in connection with this Agreement and shall use it only to perform its obligations. This obligation survives for three (3) years after termination and does not apply to information that is public through no fault of the recipient.\n\n5. Termination for cause\nEither party may terminate with immediate effect if the other commits a material breach and fails to remedy it within thirty (30) days of written notice, or becomes insolvent.\n\n6. Commercial terms\nThe Services begin on 10 September 2025. The initial term ends on 9 September 2026.\nThis Agreement renews automatically each year unless cancelled in writing at least thirty (30) days before the renewal date.\nThe annual charge is GBP 18,400.\n\n7. Payment\nInvoices are payable within thirty (30) days of receipt. Interest accrues on late amounts at 4% a year above the base rate. The Customer may withhold amounts disputed in good faith.\n\n8. Entire agreement\nThis Agreement is the entire agreement between the parties and replaces all earlier understandings about its subject matter. Changes are valid only when made in writing and signed by both parties.\n\n9. Force majeure\nNeither party is in breach for delay caused by events beyond its reasonable control. If the delay continues for more than sixty (60) days either party may terminate by giving fourteen (14) days' written notice.\n\n10. Service levels\nThe Supplier shall make the Services available at least 99.5% of each calendar month, measured excluding maintenance announced five (5) business days in advance. Where availability falls below that level the Customer may claim a service credit of 2% of the monthly charge for each full 0.5% of shortfall.\n\n11. Notices\nNotices under this Agreement must be in writing and sent by courier or by email with confirmation of receipt to the addresses on the signature page.\n\n12. Liability\nNeither party excludes liability for death, personal injury or fraud. Subject to that, the total liability of either party in any contract year is limited to 125% of the charges paid or payable in that year. Neither party is liable for loss of profit or indirect loss.\n\n13. Governing law\nThis Agreement is governed by the laws of England and Wales, whose courts have exclusive jurisdiction.\n\nSigned for and on behalf of the parties.\n\n\nAMENDMENT No. 1 (dated 2 February 2026). With effect from 1 March 2026 the annual charge in the clause headed Commercial terms is replaced by GBP 21,750. The notice period for non-renewal is replaced by forty-five (45) days. All other terms are unchanged.\n"
  },
  {
    "name": "Copperfield Print & Mail",
    "readings": [
      {
        "answer": "2027-06-30",
        "quote": "This Agreement is effective as of July 1, 2026 and its initial term ends June 30, 2027.",
        "doubt": ""
      },
      {
        "answer": "14900 USD",
        "quote": "Annual fee: $14,900 (US dollars).",
        "doubt": ""
      },
      {
        "answer": "Yes",
        "quote": "Renewal: automatic for successive twelve-month terms.",
        "doubt": ""
      },
      {
        "answer": "At least 90 days before the end of the term",
        "quote": "SCHEDULE 2. Either party may prevent renewal by notice given at least 90 days before the end of the term.",
        "doubt": "The commercial terms specify 60 days' notice, while Schedule 2 specifies 90 days."
      },
      {
        "answer": "State of Illinois",
        "quote": "This Agreement is governed by the laws of the State of Illinois, whose courts have exclusive jurisdiction.",
        "doubt": ""
      }
    ],
    "text": "SERVICE AGREEMENT\n\nbetween\n\nCopperfield Print & Mail (the \"Supplier\")\n\nand\n\nArdent Foods Group plc (the \"Customer\")\n\n1. Services\nThe Supplier shall provide the services described in Schedule 1 to the Customer with reasonable skill and care.\n\n2. Confidentiality\nEach party shall keep confidential all information of a confidential nature obtained from the other in connection with this Agreement and shall use it only to perform its obligations. This obligation survives for three (3) years after termination and does not apply to information that is public through no fault of the recipient.\n\n3. Entire agreement\nThis Agreement is the entire agreement between the parties and replaces all earlier understandings about its subject matter. Changes are valid only when made in writing and signed by both parties.\n\n4. Force majeure\nNeither party is in breach for delay caused by events beyond its reasonable control. If the delay continues for more than sixty (60) days either party may terminate by giving fourteen (14) days' written notice.\n\n5. Data protection\nThe Supplier processes personal data only on the documented instructions of the Customer, notifies the Customer of a personal data breach within forty-eight (48) hours of becoming aware of it, and deletes all personal data within thirty (30) days after the end of the Agreement.\n\n6. Commercial terms\nThis Agreement is effective as of July 1, 2026 and its initial term ends June 30, 2027.\nRenewal: automatic for successive twelve-month terms. Either party may prevent renewal by notice given at least 60 days before the end of the term.\nAnnual fee: $14,900 (US dollars).\n\n7. Payment\nInvoices are payable within thirty (30) days of receipt. Interest accrues on late amounts at 4% a year above the base rate. The Customer may withhold amounts disputed in good faith.\n\n8. Termination for cause\nEither party may terminate with immediate effect if the other commits a material breach and fails to remedy it within thirty (30) days of written notice, or becomes insolvent.\n\n9. Liability\nNeither party excludes liability for death, personal injury or fraud. Subject to that, the total liability of either party in any contract year is limited to 125% of the charges paid or payable in that year. Neither party is liable for loss of profit or indirect loss.\n\n10. Assignment\nNeither party may assign this Agreement without the prior written consent of the other, which shall not be unreasonably withheld, except to an affiliate or to a purchaser of substantially all of its business.\n\n11. Notices\nNotices under this Agreement must be in writing and sent by courier or by email with confirmation of receipt to the addresses on the signature page.\n\n12. Service levels\nThe Supplier shall make the Services available at least 99.5% of each calendar month, measured excluding maintenance announced five (5) business days in advance. Where availability falls below that level the Customer may claim a service credit of 2% of the monthly charge for each full 0.5% of shortfall.\n\n13. Governing law\nThis Agreement is governed by the laws of the State of Illinois, whose courts have exclusive jurisdiction.\n\nSigned for and on behalf of the parties.\n\n\nSCHEDULE 2. Either party may prevent renewal by notice given at least 90 days before the end of the term.\n"
  },
  {
    "name": "Kestrel Cloud Hosting Inc.",
    "readings": [
      {
        "answer": "2027-01-14",
        "quote": "The term commences on January 15, 2026 and expires on January 14, 2027.",
        "doubt": ""
      },
      {
        "answer": "126500.00 USD",
        "quote": "Annual Fee: USD 126,500.00, payable in advance.",
        "doubt": ""
      },
      {
        "answer": "No",
        "quote": "The Agreement does not renew.",
        "doubt": ""
      },
      {
        "answer": "No notice required",
        "quote": "The Agreement does not renew.",
        "doubt": "The agreement does not renew, but it does not expressly address notice to stop a renewal."
      },
      {
        "answer": "Laws of the State of Delaware",
        "quote": "This Agreement is governed by the laws of the State of Delaware, whose courts have exclusive jurisdiction.",
        "doubt": ""
      }
    ],
    "text": "SERVICE AGREEMENT\n\nbetween\n\nKestrel Cloud Hosting Inc. (the \"Supplier\")\n\nand\n\nArdent Foods Group plc (the \"Customer\")\n\n1. Services\nThe Supplier shall provide the services described in Schedule 1 to the Customer with reasonable skill and care.\n\n2. Service levels\nThe Supplier shall make the Services available at least 99.5% of each calendar month, measured excluding maintenance announced five (5) business days in advance. Where availability falls below that level the Customer may claim a service credit of 2% of the monthly charge for each full 0.5% of shortfall.\n\n3. Liability\nNeither party excludes liability for death, personal injury or fraud. Subject to that, the total liability of either party in any contract year is limited to 125% of the charges paid or payable in that year. Neither party is liable for loss of profit or indirect loss.\n\n4. Force majeure\nNeither party is in breach for delay caused by events beyond its reasonable control. If the delay continues for more than sixty (60) days either party may terminate by giving fourteen (14) days' written notice.\n\n5. Payment\nInvoices are payable within thirty (30) days of receipt. Interest accrues on late amounts at 4% a year above the base rate. The Customer may withhold amounts disputed in good faith.\n\n6. Commercial terms\nThe term commences on January 15, 2026 and expires on January 14, 2027.\nThe Agreement does not renew. Any extension requires a new written agreement signed by both parties.\nAnnual Fee: USD 126,500.00, payable in advance.\n\n7. Assignment\nNeither party may assign this Agreement without the prior written consent of the other, which shall not be unreasonably withheld, except to an affiliate or to a purchaser of substantially all of its business.\n\n8. Entire agreement\nThis Agreement is the entire agreement between the parties and replaces all earlier understandings about its subject matter. Changes are valid only when made in writing and signed by both parties.\n\n9. Termination for cause\nEither party may terminate with immediate effect if the other commits a material breach and fails to remedy it within thirty (30) days of written notice, or becomes insolvent.\n\n10. Confidentiality\nEach party shall keep confidential all information of a confidential nature obtained from the other in connection with this Agreement and shall use it only to perform its obligations. This obligation survives for three (3) years after termination and does not apply to information that is public through no fault of the recipient.\n\n11. Data protection\nThe Supplier processes personal data only on the documented instructions of the Customer, notifies the Customer of a personal data breach within forty-eight (48) hours of becoming aware of it, and deletes all personal data within thirty (30) days after the end of the Agreement.\n\n12. Notices\nNotices under this Agreement must be in writing and sent by courier or by email with confirmation of receipt to the addresses on the signature page.\n\n13. Governing law\nThis Agreement is governed by the laws of the State of Delaware, whose courts have exclusive jurisdiction.\n\nSigned for and on behalf of the parties.\n"
  },
  {
    "name": "Meridian Cleaning Services BV",
    "readings": [
      {
        "answer": "2028-05-31",
        "quote": "This Agreement takes effect on 1 June 2025 for an initial term of three (3) years.",
        "doubt": "The end date is calculated from the start date and three-year term; the document does not state it explicitly."
      },
      {
        "answer": "25800.00 EUR",
        "quote": "The charges amount to EUR 2,150 per month, excluding VAT.",
        "doubt": "Annualized from the stated monthly charge."
      },
      {
        "answer": "Yes",
        "quote": "It then renews for further periods of one (1) year each, unless terminated by either party with six (6) months' notice prior to the end of the current period.",
        "doubt": ""
      },
      {
        "answer": "Six months' notice before the end of the current period",
        "quote": "It then renews for further periods of one (1) year each, unless terminated by either party with six (6) months' notice prior to the end of the current period.",
        "doubt": ""
      },
      {
        "answer": "The laws of the Netherlands",
        "quote": "This Agreement is governed by the laws of the Netherlands, whose courts have exclusive jurisdiction.",
        "doubt": ""
      }
    ],
    "text": "SERVICE AGREEMENT\n\nbetween\n\nMeridian Cleaning Services BV (the \"Supplier\")\n\nand\n\nArdent Foods Group plc (the \"Customer\")\n\n1. Services\nThe Supplier shall provide the services described in Schedule 1 to the Customer with reasonable skill and care.\n\n2. Data protection\nThe Supplier processes personal data only on the documented instructions of the Customer, notifies the Customer of a personal data breach within forty-eight (48) hours of becoming aware of it, and deletes all personal data within thirty (30) days after the end of the Agreement.\n\n3. Assignment\nNeither party may assign this Agreement without the prior written consent of the other, which shall not be unreasonably withheld, except to an affiliate or to a purchaser of substantially all of its business.\n\n4. Liability\nNeither party excludes liability for death, personal injury or fraud. Subject to that, the total liability of either party in any contract year is limited to 125% of the charges paid or payable in that year. Neither party is liable for loss of profit or indirect loss.\n\n5. Service levels\nThe Supplier shall make the Services available at least 99.5% of each calendar month, measured excluding maintenance announced five (5) business days in advance. Where availability falls below that level the Customer may claim a service credit of 2% of the monthly charge for each full 0.5% of shortfall.\n\n6. Commercial terms\nThis Agreement takes effect on 1 June 2025 for an initial term of three (3) years.\nIt then renews for further periods of one (1) year each, unless terminated by either party with six (6) months' notice prior to the end of the current period.\nThe charges amount to EUR 2,150 per month, excluding VAT.\n\n7. Termination for cause\nEither party may terminate with immediate effect if the other commits a material breach and fails to remedy it within thirty (30) days of written notice, or becomes insolvent.\n\n8. Force majeure\nNeither party is in breach for delay caused by events beyond its reasonable control. If the delay continues for more than sixty (60) days either party may terminate by giving fourteen (14) days' written notice.\n\n9. Entire agreement\nThis Agreement is the entire agreement between the parties and replaces all earlier understandings about its subject matter. Changes are valid only when made in writing and signed by both parties.\n\n10. Confidentiality\nEach party shall keep confidential all information of a confidential nature obtained from the other in connection with this Agreement and shall use it only to perform its obligations. This obligation survives for three (3) years after termination and does not apply to information that is public through no fault of the recipient.\n\n11. Payment\nInvoices are payable within thirty (30) days of receipt. Interest accrues on late amounts at 4% a year above the base rate. The Customer may withhold amounts disputed in good faith.\n\n12. Notices\nNotices under this Agreement must be in writing and sent by courier or by email with confirmation of receipt to the addresses on the signature page.\n\n13. Governing law\nThis Agreement is governed by the laws of the Netherlands, whose courts have exclusive jurisdiction.\n\nSigned for and on behalf of the parties.\n"
  },
  {
    "name": "Pinecrest Catering Co.",
    "readings": [
      {
        "answer": null,
        "quote": "",
        "doubt": ""
      },
      {
        "answer": null,
        "quote": "",
        "doubt": ""
      },
      {
        "answer": "No",
        "quote": "This Agreement begins on 5 May 2026 and remains in force until terminated by either party on eight (8) weeks' written notice.",
        "doubt": "It gives no renewal clause; this treats continuation until termination as no automatic renewal."
      },
      {
        "answer": null,
        "quote": "",
        "doubt": ""
      },
      {
        "answer": null,
        "quote": "",
        "doubt": ""
      }
    ],
    "text": "SERVICE AGREEMENT\n\nbetween\n\nPinecrest Catering Co. (the \"Supplier\")\n\nand\n\nArdent Foods Group plc (the \"Customer\")\n\n1. Services\nThe Supplier shall provide the services described in Schedule 1 to the Customer with reasonable skill and care.\n\n2. Data protection\nThe Supplier processes personal data only on the documented instructions of the Customer, notifies the Customer of a personal data breach within forty-eight (48) hours of becoming aware of it, and deletes all personal data within thirty (30) days after the end of the Agreement.\n\n3. Confidentiality\nEach party shall keep confidential all information of a confidential nature obtained from the other in connection with this Agreement and shall use it only to perform its obligations. This obligation survives for three (3) years after termination and does not apply to information that is public through no fault of the recipient.\n\n4. Entire agreement\nThis Agreement is the entire agreement between the parties and replaces all earlier understandings about its subject matter. Changes are valid only when made in writing and signed by both parties.\n\n5. Force majeure\nNeither party is in breach for delay caused by events beyond its reasonable control. If the delay continues for more than sixty (60) days either party may terminate by giving fourteen (14) days' written notice.\n\n6. Commercial terms\nThis Agreement begins on 5 May 2026 and remains in force until terminated by either party on eight (8) weeks' written notice.\nThe Client agrees to a minimum annual spend of USD 60,000.\n\n7. Service levels\nThe Supplier shall make the Services available at least 99.5% of each calendar month, measured excluding maintenance announced five (5) business days in advance. Where availability falls below that level the Customer may claim a service credit of 2% of the monthly charge for each full 0.5% of shortfall.\n\n8. Payment\nInvoices are payable within thirty (30) days of receipt. Interest accrues on late amounts at 4% a year above the base rate. The Customer may withhold amounts disputed in good faith.\n\n9. Liability\nNeither party excludes liability for death, personal injury or fraud. Subject to that, the total liability of either party in any contract year is limited to 125% of the charges paid or payable in that year. Neither party is liable for loss of profit or indirect loss.\n\n10. Notices\nNotices under this Agreement must be in writing and sent by courier or by email with confirmation of receipt to the addresses on the signature page.\n\n11. Termination for cause\nEither party may terminate with immediate effect if the other commits a material breach and fails to remedy it within thirty (30) days of written notice, or becomes insolvent.\n\n12. Assignment\nNeither party may assign this Agreement without the prior written consent of the other, which shall not be unreasonably withheld, except to an affiliate or to a purchaser of substantially all of its business.\n\nSigned for and on behalf of the parties.\n"
  }
];

/** Open the sample table, or the one that is there. Answers its id. */
export async function loadSample(ctx: BlockContext): Promise<string> {
  const there = (await allTables(ctx)).find((table) => table.sample);
  if (there !== undefined) return there.id;
  const table = newId("t");
  const now = Date.now();
  const questions = QUESTIONS.map((question) => ({ ...question, id: newId("q") }));
  // The documents first: a table on the list is never half there.
  for (const [order, { name, readings, text }] of DOCUMENTS.entries()) {
    const version = versionOf(text);
    const cells = questions.map((question, at): [string, Cell] => {
      const { answer, quote, doubt } = readings[at]!;
      return [question.id, { ...NO_CELL, reading: { answer, quote, doubt, at: locate(text, quote), asked: askedOf(question), version } }];
    });
    await addDocument(ctx, { id: newId("d"), table, name, addedAt: now + order, version, pages: null, scans: 0, file: null, cells: Object.fromEntries(cells) }, text);
  }
  await addTable(ctx, { id: table, name: "Supplier agreements", sample: true, createdAt: now, questions });
  return table;
}
