# The plan: the Chairman's Office document system

> A text copy of the interactive plan page Sri agreed on 2 and 3 December 2026. The page is the master; this copy travels with the code. Where the page was interactive, only its words are here.

Chairman's Office Interactive Plan

-

-

-

Chairman's Office document system

Plan as of 3 December 2026

The stamp
The vault
How it works
Saving
Paper
Finding
AI apps
Privileges
Edge cases
Rollout
Decisions
Build notes

## One file per document. Final is a stamp.

This is the plan for the Chairman's office: one web app as the only screen, every Word, Excel and PDF file in one Microsoft 365 vault, and any paper on screen in under 60 seconds.

Whoever did the work presses Final. Finals change, often many times, so each press freezes a numbered, dated copy with that person's name and a line saying what changed. The newest one is always marked Current, and each one shows where it was sent and on what date.

The demo below behaves the way the app will. Press the buttons and watch both sides.

### Working pencil: one living file

Draft

Loan request letter to bank.docx

SMRU / Hostel Block loan

Autosaved versions: 14 Heading for Rev 2

Edit the draft
Mark Final
Reopen for a small correction
Reopen for a new revision
Record where it went
Start again

Rev 1.1 is the current final. The same file is a draft again, heading for Rev 2.

### Records ink: frozen copies, newest first

- Final Rev 1.1 Rev 1.1: Corrected the date in the subject line Stamped 19 Nov 2026 by the PS. Went to the bank on 19 Nov 2026, by email. Current

- Final Rev 1 Rev 1: First issue to the bank Stamped 12 Nov 2026 by the PS. Went to the bank on 12 Nov 2026, by hand. Their inward no. 3321. Superseded

Nobody edits a stamped copy. The stamp and the revision number stay inside the app: a paper that goes out shows its reference number, its date and a small code that tells an outsider nothing.

#### Working is pencil

One living file per document. Word and Excel save it by themselves and keep every version in between.

#### Records is ink

Every Final freezes an exact copy with a number and a date. Exactly one is Current; older ones stay, marked Superseded.

#### Two sizes of change

A small correction becomes Rev 2.1. A change in content becomes Rev 3. Both take one press.

#### Every stamp says who and why

The name comes from that person's sign-in to the app. AI compares the two copies and drafts the one-line change note.

### In this plan

- The stamp

- What changes

- Where files live

- Businesses and Matters

- How the parts fit

- Follow a paper

- How to save

- Editing together

- Print, sign and scan back

- One prompt, every place

- Where, when, what

- One API for every AI

- Roles and privileges

- Rules and protection

- Edge cases

- Rollout

- Decisions needed

- Build notes

### What changes for the office

The office stops managing copies and starts managing one living file per document.

| Today | With the system |

| Files sit on desktops, pen drives, email and WhatsApp | Every file sits in one vault, reached through one web app |

| Copies named final, final2, final_v3 | One file per document; each final is a stamp: Rev 1, Rev 1.1, Rev 2 |

| A document is called final, then changed again and again | Every final is frozen with a change note, and work carries on in the same file |

| Nobody knows which final went to the bank | Each final lists where it went, on what date, how and with what proof, and the app flags anyone holding an old one |

| Nobody knows who changed what | The preview marks each changed paragraph with a name and a time, and every stamp carries the name from that person's sign-in to the app |

| The signed paper and the file on the PC drift apart | Papers are printed from the app with a small code, so the signed scan attaches itself to the exact version that was signed |

| Word and Excel on every PC run on one shared Microsoft account | That account's files flow into the app by themselves, and the app's own sign-in says who did what |

| Staff work in ChatGPT and Claude, away from the office's papers | Claude and ChatGPT reach the papers through one API, as the signed-in person, and what they save lands in its Matter |

| Scanned letters cannot be searched | Scans are read by OCR, so their words become searchable |

| A paper may be on a PC, in a mailbox or somewhere in the office OneDrive | One prompt pulls from every connected place and says where each result lives |

### Where files live

All files live in one office-owned SharePoint site, with one library for each of five rooms.

#### Inbox

New arrivals not yet filed: scans, email attachments, WhatsApp files.
Everyone. Emptied daily.

#### Working

Live Word and Excel drafts, in pencil.
Everyone edits.

#### Records

Stamped copies of every revision, and every letter received, in ink.
Only the stamp and the records owner.

#### Library

Research papers, reports and reference material.
Everyone adds. Nobody edits.

#### Legacy

The old files, moved in as they are and still searchable.
Read only.

**Folders** Working, Records and Library go two levels deep, Business then Matter. A Matter is one task, project or deal, like one physical office file: `SMRU / Hostel Block DPR`.

**Tags** Every file carries four tags set at filing: Business, Matter, Document type and Status. The app adds party, document date, reference number, revision and a one-line summary.

**Names** Working files have plain names with no date, version or the word final: `Hostel Block DPR.docx`. Stamped copies are named by the system: `SMRU_Hostel-Block-DPR_Rev02_2026-12-02.pdf`.

**Confidential** Add a sixth room if some papers are only for the Chairman and one or two others.

#### Your office works on one Microsoft 365 account

Word and Excel on every PC are signed in to the same account. The plan keeps that as it is and builds around it.

| Because every PC uses the same account | The plan does this |

| Everything staff save lands in that account's OneDrive | The app is connected to the account once and pulls every file in. Whatever is not yet filed shows under Needs filing |

| Microsoft cannot tell one person from another | Each person has their own sign-in to the web app, and every name comes from there |

| Word would write the same name on every change | Each PC's Word is given its user's name once, so tracked changes and comments carry the right name |

| SharePoint cannot give one person more rights than another | The app decides who may do what. SharePoint still keeps Records read-only for every PC |

| Everyone knows the password, including people who leave | It is changed the day someone leaves, and it is never used as a login to the app |

Why the vault is a SharePoint site and not that account's OneDrive: the account that owns a OneDrive can change or delete anything in it, so a stamped copy kept there could be altered from any PC. In a site, the same account gets edit rights on Working and only read rights on Records. Both are the same storage, with the same version history, the same Word and Excel editing and the same API.

Microsoft licenses Microsoft 365 for each user ( licensing guidance ), and one licence covers up to five PCs for that one person ( subscriptions and licences ). An account for each person would also let Word, Excel and SharePoint name people by themselves. The plan works either way; it is the second decision in the list.

### Businesses and Matters

Every file belongs to one Business and one Matter. Creating a Business is a controlled step, so the list stays short and nobody has to guess where a paper goes.

**Business** One institution, company or trust the Chairman runs: anything with its own letterhead. Each has one short code, such as `SMRU`. Only the records owner or the admin creates one.

**Matter** One task, project or deal inside a Business, like one physical office file. Any staff member creates one while filing. A standing Matter never ends, such as Banking. A project Matter is closed when the work is done.

**Chairman's Office** A Business that exists from day one, for papers that belong to no single business.

#### Try it: create a Business

Name

Short code, 2 to 6 letters or digits

Who can see it
The whole office
Only named people

Create Business

##### What the app creates

##### Businesses so far

An example only. Nothing is created from this page.

#### Four habits that keep the list clear

- One Business per letterhead. A department or a one-time project is a Matter, not a Business.

- The short code never changes. Folders and file names carry it. The full name can change at any time.

- Close, never delete. A closed Business or Matter leaves the pick lists. Its files stay, read-only and searchable.

- Merge twins. When two Matters turn out to be the same, the records owner merges them, and files and history follow.

### How the parts fit

Everything enters through the web app. Word and Excel are opened from it and save straight into the vault. One prompt searches the vault, mail and every other connected place.

If the web app is ever down, every file is still in the vault in the same rooms and folders, and staff can open it there.

#### The six screens

| Screen | What you do there |

| Home | Type a prompt to search or ask; see Recent, Today in the office and Waiting |

| Inbox | File new arrivals: check the AI's suggested tags and press File. A scan that carries a code attaches itself to its version |

| Matter | See one Matter in full: drafts, stamped copies, letters in and out, and a timeline |

| Document | See the file card, preview the file with who changed what, open it in Word or Excel, see every version and revision, compare any two, print any of them, press Mark Final or Reopen |

| Register | The inward and outward registers, numbered automatically, showing where each final went and who holds which revision |

| Admin | Create Businesses; manage document types, templates, people and their logins, roles, the office account, connected mailboxes, AI connections and the Confidential room |

PDFs and scans open inside the app. Word and Excel files open in Word and Excel in a new tab, because Microsoft's own editors are what make live co-editing work. Every save returns to the same file and shows up in the app.

### Follow a paper, end to end

Four walk-throughs show the system at work. The tag on the right says where the paper is at each step.

#### A paper letter arrives

- Staff scan it, or photograph it on a phone, and drop it into the app. Inbox

- OCR and AI read it and suggest tags: sender, date, reference number, Business, Matter and a one-line summary. Inbox

- Staff correct anything wrong and press File. The letter gets an inward number and moves under its Matter. Records

- If it needs a reply, staff set an owner and a due date. It stays on the Pending list until the reply goes out. Records

#### A reply is drafted and sent

- On the Matter page, staff press New document and pick the letterhead template. Working

- Two or three people open it in Word and write together. Every save goes back to the same file. Working

- Staff press Print and take the paper to the Chairman. He says what to change, and staff make the changes in the same file. Working

- When he is satisfied, the person who did the work presses Mark Final. The app stamps an exact copy as Rev 1, under that person's name. Records

- Staff print Rev 1 from the app. The Chairman signs it and the office seal goes on. Staff scan the paper, and the code on it attaches the scan to Rev 1. Records

- The paper goes out by hand, post or email with an outward number. It shows the reference number and date, never the revision. Rev 1 now lists where it went, on what date and who took it. Records

#### A DPR goes final five times

- A DPR is a package: the report, its Excel sheets and its annexures in one folder. It is stamped together as Rev 1. Records

- A wrong figure is spotted the next day. Staff reopen for a small correction and keep working in the same files. Working

- The fix is stamped as Rev 1.1 with the note "Corrected the cost in table 4". Rev 1 is marked Superseded. Records

- Weeks later the bank asks for changes. Staff reopen for a new revision, and it is stamped as Rev 2. Records

- The app flags that the bank still holds Rev 1.1, so staff send Rev 2 and the register records it. Records

- Two more corrections follow: Rev 2.1 and Rev 2.2. All five copies stay, and only the newest is Current. Records

#### Someone needs a paper

- They type what they remember into the prompt box, such as "everything on the hostel block loan". Prompt

- The app searches the vault and every connected mailbox at once, the Chairman's included for the people he names. Prompt

- Results say where each item lives and show a Current, Draft or Superseded mark. One click opens it. Prompt

- Anything found outside the vault can be filed into its Matter with one press. Inbox

- For a fact inside a file, they ask in plain words. The AI answers with the figure and a link to the page it came from. Prompt

### How to save

Staff keep using Word and Excel as they do today. One thing changes: new work starts in the app, and every other file goes to the Inbox.

#### You are starting something new

- In the app, open the Matter and press New document.

- Pick the template. The app names the file and creates it in Working.

- It opens in Word or Excel with AutoSave on. Type, then close. There is no Save step.

#### You are continuing a document

- Find it in the app, from the prompt box, Recent or its Matter, and press Open.

- Check that AutoSave shows On, type, then close.

- For a different document based on this one, press New from this in the app. Do not use Save a Copy.

#### You already have a file on your computer

- Drag it into the app's Inbox, or copy it into the Inbox folder on your PC.

- Check the suggested Business, Matter, type and name, then press File.

- Delete the copy left on the Desktop or the pen drive.

#### You opened Word or Excel first, by habit

- Press Save. The Save window already points to the Inbox folder.

- Give it any plain name and close the file.

- File it from the app's Inbox. From then on, open it from the app.

#### What happens to the name

| Saved as | Filed as | Where the rest went |

| `SMRU hostel DPR final v3.docx` | `Hostel Block DPR.docx` | SMRU is the Business tag, Final is a stamp, and v3 is in the version history |

| `Document1.docx` | `Loan request letter to bank.docx` | The app proposes a name from the content, and staff confirm it |

| `bank reply 12-11-26 (2).pdf` | `Bank reply on sanction terms.pdf` | The date is kept as a tag, and the duplicate copy is refused |

#### Never

- Save to the Desktop, Documents or a pen drive

- Use Save a Copy to make a v2 or a final

- Put final, a date or your name in a file name

- Keep working on a file that still sits in the Inbox

- Email a draft as an attachment inside the office

- Print a paper for signature straight from Word

For a file opened from the vault, Word and Excel show Save a Copy in place of Save As ( What is AutoSave? ).

#### Set up once on each PC

- Connect the vault's Inbox library to the PC, with Add shortcut to My files or the Sync button. It then shows as a folder in File Explorer ( syncing SharePoint files ).

- In Word, and again in Excel, open File, Options, Save. Tick Save to Computer by default and set Default local file location to that Inbox folder. The setting is separate for each program ( save settings in Office ).

- In Word, open File, Options, General. Type the person's own name and initials under User name, and tick Always use these values regardless of sign in to Office ( Word options ). The setting applies to every Office program on that PC.

- Pin the web app to the taskbar and make it the browser's start page.

A file saved into the Inbox folder uploads to the vault by itself. Only the Inbox is connected this way. Working and Records are opened from the app, so nobody rearranges them by hand. A file saved anywhere else in the office OneDrive is not lost: the app watches that OneDrive and lists the file under Needs filing.

Step 3 matters because every PC is signed in to the same Microsoft account. Without it, every tracked change and comment would carry that account's name. On a PC used by two people, each needs their own Windows sign-in, so that each keeps their own name in Word.

### Editing together in Word and Excel

Several people can type in the same Word or Excel file at the same moment, and the file saves itself.

- Opening. Press Open on the Document screen. Anyone else who opens the same file joins it, and there is no mode to switch on. Word labels the other person's cursor with the Microsoft account, which is the same for everyone, so the app's Who has it open line gives the real names.

- Saving. AutoSave writes changes to the cloud every few seconds. The first change in a session adds a version, and after that a new version is added about every 10 minutes ( What is AutoSave? ).

- The check. AutoSave must show On in the top-left corner. If it is Off or greyed out, your changes are not reaching the shared file: close it and open the file from the app.

- Same cell. In Excel, when two people change one cell, the last saved change wins, so give each person a sheet or an area ( Excel co-authoring ).

- Excel extras. Show Changes lists which cell changed, with the old value ( Show Changes ). Under one shared account every line there has the same name, so the app's own record supplies the person. Sheet View lets one person filter or sort without disturbing the others.

- Review. Keep Track Changes on in Word drafts and use comments, instead of sending copies. Track Changes is what lets Word and the app show who changed which paragraph.

#### What stops co-editing

- The file is checked out

- It is password-protected

- It is marked as final inside Word

- It is in an old format: .doc or .xls

- Someone opened it in an old Office version

The app converts old formats when a file is filed and never uses check-out ( Word co-authoring problems ).

#### Who changed what

Before anyone stamps, the preview marks each changed paragraph with a name and a time. Word shows the same marks, because the app reads them from the file itself.

Everyone's changes
Ravi
Lakshmi
As it will go out

Loan request letter to bank.docx

3 changes since Rev 1.1: Ravi 2, Lakshmi 1

Sub: Request for a term loan for the new hostel block

Ravi 1 Dec, 10:12 We request the bank to sanction a term loan of ₹ 9.5 10.2 crore for the hostel block.

The project cost and the means of finance are set out in the DPR enclosed.

Lakshmi 1 Dec, 15:40 The loan will be repaid in 28 32 quarterly instalments after a moratorium of one year.

Ravi 2 Dec, 09:05 The trustees' resolution dated 24 November 2026 is enclosed as Annexure C.

We request you to consider the proposal favourably.

Example data, made up for this plan.

- In Word. Review, then Track Changes, shows the same insertions and deletions with the same names ( Track changes in Word ). New drafts come from the office templates, which are saved with Track Changes switched on.

- Where the name comes from. Every PC is signed in to the same Microsoft account, so each PC's Word is given its user's name once. Word then writes that name on tracked changes and comments ( author name ).

- Excel, PDFs and files with tracking off. The app compares each saved version with the one before and credits whoever had the file open from the app in that time.

- Two people in the same file. In Word each tracked change still has its own name. In Excel the app shows the old and the new value and names both people; it cannot split their work.

- Opened outside the app. The change shows as Not known. Opening from the app is what gives a change its name.

- Outside copies stay clean. The marks and names are for the office. A copy that leaves has every change accepted and no names inside.

### Print, sign, seal and scan back

Official papers are still signed and sealed by hand. So every version has a Print button, and a small code on the paper brings the signed scan back to the exact version that was signed.

Follow the same letter after its next stamp, Rev 2. Press the button at each step.

#### The paper what leaves the printer

Scan attached in the app
Ref: OUT/2026-27/0147 2 December 2026

Received Inward 4471

Chairman

Page 1 of 2

The paper shows a reference number, a date and the code. It never shows a revision. The code drawn here is a picture, not a working one.

#### In the app what this final shows

##### Loan request letter to bank

Final Rev 2

**Version** Rev 2, the current final

Print Rev 2
Start again

Rev 2 is stamped and has never been printed.

#### What the code is

- A random key. It holds no name, no Business and no revision. A phone that scans it is sent to the web app, which asks for sign-in. An outsider gets nothing more.

- One on every page. So the app can tell when a page is missing, out of order or taken from another print.

- Every scan reaches the server. Staff see the paper's card: which version it is, and whether a newer final exists. The server logs each scan with its time, and with the name when the person is signed in.

- On every version. A draft can be printed too. The app keeps the exact text that was printed, so a paper always matches a stored copy.

- It finds; it does not prove. A code can be photocopied. The signed scan stored in the app is the reference.

#### What the app cannot know

- Whether the page really came out of the printer

- Whether a signature or a seal is genuine

- A correction made by pen, unless someone says so

- A paper printed straight from Word, which has no code

So the app asks one question when a signed scan is attached: was anything changed by hand? And the fifth office rule is to print papers for signature from the app.

#### Where each final went

Every final carries its own list: who received it, on what date, how it went and the proof. This is the list for the letter above.

| Final | Went to | On | How | Proof |

| Rev 1 | The bank, loans desk | 12 Nov 2026 | By hand, taken by the PS | Office copy with the Received stamp, inward no. 3321 |

| Rev 1.1 | The bank, loans desk | 19 Nov 2026 | Email from the Chairman's mailbox | The sent mail, found by the app |

| Rev 2 | The bank, loans desk | 2 Dec 2026 | By hand, taken by the PS | Office copy with the Received stamp, inward no. 4471 |

| Rev 2 | The trust board members | 2 Dec 2026 | Email from an office mailbox | The sent mail, found by the app |

Example data, made up for this plan.

#### How a line gets onto that list

- By email. Nobody types anything. The app sees the sent mail and matches its attachment to the final.

- By hand, post or courier. The person printing picks the receiver, or adds it later in one line with the courier or inward number.

- Through a portal. The acknowledgment the portal gives is saved as the proof.

- Nothing recorded. The final shows Not sent anywhere yet, and after three days the person who stamped it is reminded.

#### Three ways a scan comes back

- The office scanner. It is set once to send scans to the office Inbox. The app reads the code on each page and attaches the scan with no click.

- A phone. Point the camera at the code, sign in, press Add signed copy and photograph the pages.

- By hand. On the version, press Attach signed copy and choose the file. This is also the way for a paper with no code.

When a newer final is stamped, the app lists everyone who still holds the older one, taken from these lines.

### One prompt, every place

Type what you need once. The app pulls matching files, mails and facts from the vault, the mailboxes and every other connected place, and says where each one lives.

Everything on a topic
A fact inside a file
The latest final
A filtered list

Prompt

everything on the hostel block loan

Example data, made up for this demo.

#### The places one prompt reaches

| Place | How the app reaches it | Who sees the results |

| The vault | The app's own index of every file, tag and register entry | The whole office; Confidential by permission |

| The Chairman's mailbox | Read by the app itself, which is limited to the connected mailboxes | Only the people the Chairman names |

| Each office member's mailbox | Read by the app in the same way: message text and attachments | The whole office, except mail marked personal |

| The office OneDrive | Watched by the app: every file saved there is pulled in and listed under Needs filing | The whole office |

| Signed and acknowledged papers | Scanned back, attached to their version and read by OCR | Whoever can open that document |

| WhatsApp, paper, pen drives | Cannot be searched by any app, so they come in through the Inbox | The whole office, once filed |

Microsoft's own search shows a mailbox only to its owner ( searching Outlook messages ). So the app reads the connected mailboxes itself and keeps its own index. The list of connected mailboxes shows in the app, and only the admin changes it, on the Chairman's written word.

#### What connected mail adds

- The outward register fills itself. When a stamped copy leaves from a connected mailbox, the app matches the attachment and adds the line under that final: who received it, and when.

- A draft sent outside is noticed. An attachment that matches no stamped copy raises a note for the records owner.

- Mail nearly files itself. Mail from a known party is suggested for its Matter, and one press files it with its attachments.

#### Five rules for connected mail

- Personal mail stays out. A folder named Personal is never read, and a mailbox owner can hide any single mail.

- One mail, one result. A mail that sits in five mailboxes shows once, with the list of mailboxes.

- A deleted mail leaves the search, unless it was filed. Filing makes the vault's own copy.

- A leaver's mailbox is kept. The admin converts it to a shared mailbox, which keeps all its mail ( shared mailbox ).

- Old mail has a start date. Only mail after that date is read, and newsletters are skipped.

#### What AI does, and who checks it

| Job | What AI does | Human check |

| Filing | Reads a new file and suggests tags, sender, date and a summary | Staff confirm before it is filed |

| Prompt | Turns plain words into filters, keywords and the places to search | Results always show the real items and where they live |

| Answers | Reads the best-matching passages and writes a short answer | Every answer links to its source page; no source, no answer |

| Change notes | Compares two revisions and drafts what changed | The person stamping edits the line |

| Research | Answers a question from the web and lists its sources | It stays Unchecked until a person checks the figures |

AI never edits, moves or deletes a file, whether it is the app's own AI or Claude and ChatGPT coming through the one API. Papers in the Confidential room are not sent to an outside AI unless the office decides otherwise.

### Where, when, what

Nobody has to remember where a file is or what state it is in. Every file shows the same card, and Home lists what moved today.

#### Hostel Block DPR

Final Rev 2.1

**What** Detailed project report, a package of 6 files. Cost and plan for the new hostel block.

**Belongs to** SMRU / Hostel Block DPR

**Where** Working holds the living files. Records holds 4 stamped copies.

**When** Started 3 Aug 2026. Stamped 12 Nov 2026. Last changed 28 Nov 2026.

**Who** Drafted by the planning officer, stamped by the PS.

**Paper** Rev 2.1 printed and signed on 12 Nov 2026. Signed scan attached.

**Went to** The bank on 13 Nov 2026, by hand. Their inward no. 3388. The bank holds Rev 2.1.

**Since the stamp** 6 saves in Working that are not yet final.

**Next** Reply to the bank, due 10 Dec 2026.

Example data, made up for this plan.

#### Five ways in, without knowing where it is

- Recent. The files you opened or changed in the last 14 days.

- Today in the office. Everything filed, changed, stamped or sent today, newest first, with who did it.

- Waiting. Letters awaiting a reply, Inbox items not yet filed and papers that are out with someone.

- Browse. Business, then Matter, then its papers in date order, for anyone who thinks in folders.

- The code on a paper. Point a phone at the code on any print. The app opens that paper's card and says whether it is still the current final.

The line Since the stamp answers the commonest confusion: whether the final on record is still the latest work, or the draft has moved on.

### One API for every AI

The papers stay in the web app. Staff can chat in Claude or ChatGPT, and the AI reaches into the web app through one API to search, fetch, see and manage. The app's own prompt box uses the same API.

Think of it as one counter. Every AI queues at the same window, shows whose login it carries, and is handed only what that person may see.

Claude Staff chat here

ChatGPT Staff chat here

The app's prompt box The same API, from inside

One API four jobs

Search One question across the vault, the mail and the registers. Each result says where it lives.

Fetch The whole file, the whole mail with its attachments, the whole document. Nothing is cut.

See The file card: versions, finals, who changed what and where each final went.

Manage Save an answer into a Matter, file an Inbox item, tag it, record where a final went.

Every call passes the same three checks: the person's own login, their privileges, and a line in the log.

#### Watch one request cross the counter

Pick what a person types in Claude. The lines below are what the web app does and logs.

What did the bank reply to our loan letter?
Give me the whole DPR, I am reworking chapter 4
Save this summary to the Hostel Block loan matter
Mark Rev 3 final and delete the old drafts

| Job | What the AI asked for | What the web app did |

Example data, made up for this plan. Every line is logged under the person's name and the AI it came through.

#### Five rules at the counter

- The AI carries a person's login. Each person connects Claude or ChatGPT with their own web app login. The AI sees and does only what that person may, and every call is logged under their name and the AI it came through.

- Fetch gives the whole thing. Nobody can know in advance which part will be needed, so files, mails and documents come in full. A very large one comes in numbered parts, and the reply always says how many.

- Reading is wide, managing is narrow. Through an AI a person can save, file, tag and record. Each of these asks the person to confirm first.

- A final is named as a final. Every fetched paper starts with its status and revision, so an AI cannot pass off a superseded copy as the current one.

- What comes in through an AI is pencil. A summary or note saved by an AI goes to the Library as AI research, marked Unchecked, and never to Records.

#### What no AI can do through the API

- Mark Final, reopen or withdraw a stamp

- Delete or move a file

- Send anything outside the office

- Change a role or a privilege

- Open the Confidential room

A received letter or mail can carry hidden instructions written for an AI. An AI that can only read and add things cannot be tricked into stamping, deleting or sending.

#### How each AI connects

| AI | What it needs | Who sets it up |

| Claude | Any plan. The web app is added as a custom connector ( custom connectors ) | On a team plan the owner adds it once. Then each person connects with their own login |

| ChatGPT | A Business, Enterprise or Edu workspace ( MCP in ChatGPT ) | A workspace admin adds and publishes it. Then each person connects |

| The app's own prompt box | Nothing extra. It calls the same API from inside | Built in |

| Any other AI app | Support for the same open connector standard, MCP | The admin allows it in the web app first |

What an AI fetches leaves the office: the text travels to that AI company inside the chat. On personal plans each person's own setting decides whether chats are used to train models ( ChatGPT data controls , Claude consumer terms ). Team and business plans keep them out of training by default ( ChatGPT , Claude ). So office work runs in the office's team or business workspace.

The connector needs the web app on a public https address, because Claude calls it from Anthropic's servers and not from the office PC. The printed codes need that public address too.

#### Research with AI still ends in the Library

Research counts only once it is saved in the vault. It goes in as pencil, marked Unchecked, until a person checks it.

#### From a chat to the Library

- Do the research in Claude or ChatGPT with the web app connected, or in the app's own prompt box.

- Save it. In a connected AI, say Save this to the Matter. In the app, press Save to Library. From a tool that is not connected, upload the answer into the Inbox and choose the type AI research.

- The app files it under its Business and Matter with four extra facts: the tool used, the question asked, who asked and the date. Links the AI cited are kept with it.

- It carries an Unchecked mark on its card, in search results and in any answer that uses it.

- Someone checks the figures against the sources and presses Mark as checked. The mark turns to Checked, with their name and the date.

Unchecked becomes Checked

#### Rules for AI tools

- Saved or it does not count. A chat left in an AI account is invisible to the office.

- Office papers go only through connected AI apps. Never paste a paper into a tool that is not connected.

- Unchecked stays out of letters. Never quote an Unchecked figure in a letter or a DPR.

- Ask the vault first. Before new research, ask the AI what the vault already holds on the topic.

No system can stop a person pasting text into an outside tool. The connected apps make the right way the easy way, and the rule covers the rest.

### Roles and privileges

Each person signs in to the app as themselves, and the app takes the name from that sign-in for everything they do. The role decides what they can do. SharePoint's own permissions stand behind the rooms, the same for every PC, because Word and Excel all run on one shared Microsoft account.

| Role | Who | What they do |

| Records owner | One named person, such as the Chairman's PS | Keeps the Inbox empty, owns Records, creates Businesses, corrects wrong filing |

| Staff | The five or six people in the office | File, draft, research, search, and mark their own work Final |

| Admin | IT | App logins, roles, the shared Microsoft account, connected mailboxes, AI connections, backups and the app itself |

| The Chairman | Reads on his phone if he wishes | Nothing to click. Staff record his word and attach his signature |

#### Who can do what

| Action | Staff | Records owner | Admin |

| Search and open files in the Businesses open to them | Yes | Yes | No |

| Search the office members' mailboxes | Yes | Yes | No |

| Search the Chairman's mailbox | If named | If named | No |

| Drop files into the Inbox and file them | Yes | Yes | No |

| Create and edit drafts in Working | Yes | Yes | No |

| Create a Matter | Yes | Yes | No |

| Create, rename or close a Business | No | Yes | Yes |

| Merge or move a Matter, re-file a paper | No | Yes | No |

| Mark Final: a new revision or a small correction | Yes | Yes | No |

| Delete a draft | Own drafts | Yes | No |

| Withdraw a stamped copy | Own, before it goes out | Yes | No |

| Remove a stamped copy for good | No | With admin | With records owner |

| Send a clean stamped copy outside | Yes | Yes | No |

| Print any version, draft or final | Yes | Yes | No |

| Attach a signed scan, and record where a final went | Yes | Yes | No |

| Move a signed scan to another version | No | Yes | No |

| See who changed what in a file they can open | Yes | Yes | No |

| Mark AI research as checked | Yes | Yes | No |

| Connect Claude or ChatGPT with their own login | Yes | Yes | No |

| Search, fetch and see through an AI: the same papers as in the app | Yes | Yes | No |

| Save, file, tag and record through an AI | Yes | Yes | No |

| Mark Final, delete, send or change rights through an AI | No | No | No |

| Choose which AI apps may connect, and switch a connection off | No | No | Yes |

| Hide a mail from search | In their own mailbox | Yes | No |

| Open the Confidential room | If named | If named | No |

| Connect or disconnect a mailbox | No | No | On the Chairman's word |

| Manage people, roles, lists and templates | No | No | Yes |

| Read the audit log | No | Yes | Yes |

A button a role cannot use is not shown, and the server refuses the action even if it is requested directly. The Chairman has nothing to click.

#### The second lock: each room in SharePoint

| Room | What the shared Microsoft account can do there | Who writes there |

| Inbox | Add and edit (the Contribute level) | Staff, from a PC or the app |

| Working | Add and edit (the Contribute level) | Staff, in Word and Excel |

| Records | Read only | Only the app, when someone marks Final |

| Library | Read only | Only the app, when staff add through it |

| Legacy | Read only | Only the app, during bulk filing |

| Confidential | Nothing | The people named, through the app |

By default SharePoint gives site members the Edit level, which also lets them add and delete whole libraries. The vault lowers that to Contribute on Inbox and Working and Read on the other rooms ( permission levels ). Every PC uses the same Microsoft account, so this lock is the same for everybody. Rights that differ from person to person live only in the app.

#### Who can see what, and whose name is recorded

- The whole office sees every Business, unless a Business is limited to named people. A limited Business is hidden from everyone else in the app, and its folder is closed to the shared Microsoft account, so its files open only through the app ( folder permissions ).

- Single sensitive papers go to the Confidential room, which opens only for the people named, and only through the app.

- Connected mail follows the mailbox. An office member's mailbox is searchable by the whole office, except mail marked personal. The Chairman's mailbox opens only for the people he names.

- Names come from the app's sign-in. Nobody types a name. Inside Word, tracked changes and comments carry the name set once on that PC, because the Microsoft account is the same on all of them.

- Only the admin changes a role. Every change is logged, and a person who leaves loses access the same day: their app login is switched off and the shared Microsoft password is changed.

- Microsoft 365 administrators can give themselves access to any site, so that role belongs to one or two named people ( SharePoint Administrator role ).

### Rules and protection

Five rules and a few safeguards keep the vault clean and safe.

#### Five rules for the office wall

Office order

- Everything lives in the vault. Nothing stays on desktops, pen drives or WhatsApp.

- Never Save As or Save a Copy. Open the same file.

- No final, v3 or person's name in a file name. Status is a tag, and Final is a stamp.

- Send links inside the office, and only clean stamped copies outside it.

- Print papers for signature from the app, and scan the signed paper back the same day.

#### Protection and backup

- Access. Each person has their own login to the app, with a one-time code as the second step. The one Microsoft account that Word and Excel share has only the rights every PC needs, and its password changes whenever someone leaves.

- Rooms. Records is read-only for staff, and the Confidential room opens only for the people named.

- Deleted files. SharePoint keeps a deleted item in its recycle bin for 93 days ( data resiliency ).

- Mass damage. A whole library can be rolled back to any moment in the last 30 days. That restore relies on file versions, so version limits stay generous.

- Old versions. Version history is a safety net. Under Microsoft's Automatic setting, versions older than 30 days are thinned to hourly, then daily, then weekly ( version storage ). Stamped copies are the permanent record.

- Second copy. The app copies Records and its own database to separate storage every night.

- Outside sharing. Only stamped copies leave the office, as clean copies: no revision number, no tracked changes, no comments and no author names. Each one is logged against its final, with where it went.

- Printed papers. The code on a print holds a random key and nothing else. Every print and every scan of a code is logged.

- AI apps. Claude and ChatGPT reach the papers only through the one API, as the signed-in person. They can read and add, never stamp, delete or send, and every call is logged.

- Mail copy. The app's database holds the text of connected mail, so it is encrypted, its backups are encrypted, and it opens only through the app's own access check.

- Audit. The app logs who filed, opened, stamped or shared each document, and who opened which mail.

### Edge cases

These are the situations the system must handle. Each row says what the system does and who has to act.

All
Editing and versions
Finals and revisions
Print, sign and scan
Intake and filing
Saving and organising
Prompt, mail and AI
AI apps and the one API
People and access
When something breaks

Find a situation

| Situation | What the system does | Who acts |

### Rollout

The vault goes live in week 1 with no code, and the web app follows in five steps. A phase closes only when its check passes.

1

#### Vault

Week 1 Site, rooms, privileges, tags and the five rules. Inbox folder and the person's name in Word on every PC. No code. The steps are Parts 1 to 6 of the Microsoft setup .
Done when all new work starts in the vault.

2

#### App core

Weeks 2 to 4 The app's own logins and roles, the office account connected, New Business and New Matter, filing, open in Word and Excel.
Done when staff file and open from the app.

3

#### Stamp and search

Weeks 4 to 6 The stamp with revisions and change notes, clean outward copies, registers, the file card, search inside files.
Done when 20 past requests are found in 60 seconds each.

4

#### Paper and names

Weeks 6 to 8 Print with the code on every version, scan-back, where each final went, and who changed what in the preview.
Done when a signed scan attaches itself to its version with no click.

5

#### AI and every place

Weeks 8 to 10 Suggested tags, answers with sources, the mailboxes connected to the prompt, and the one API opened to Claude and ChatGPT.
Done when the same question finds the same papers from the app and from Claude.

6

#### Old files

From week 10 Old files filed in bulk, exact duplicates merged.
Done when the old folders are switched off.

Timings are rough estimates for one builder using AI-assisted coding.

#### Old files move in three passes

- Week 1: copy every old folder into Legacy as it is, so nothing is left outside the vault. Old files in the office OneDrive are listed by the app as soon as the account is connected.

- From week 2: file each active Matter properly through the Inbox as it is touched.

- From week 10: run the remaining old files through filing in bulk, merging exact duplicates.

### Decisions needed

Eighteen answers still change what gets built. The working assumption sits under each one. Tick a line when it is settled.

- Is the shared Microsoft 365 account a work account under the university, or a personal one? Assumed: a work account, so the vault can be a SharePoint site. A personal account has no SharePoint.

- Will each person get a Microsoft account of their own later? Assumed: not now. The plan runs on the shared account; own accounts would let Word, Excel and SharePoint name people by themselves.

- Which Office is on the PCs? Assumed: Microsoft 365 subscription apps, which AutoSave needs.

- Who can create the site and give admin consent for the app? Assumed: the tenant admin does it once.

- Who may see the Chairman's mail in search results? Assumed: only the people he names. Office members' mailboxes are open to the whole office.

- From what date is old mail read, and what stays out? Assumed: the last three years, with a Personal folder and newsletters left unread.

- Where does each mailbox live: Microsoft 365, Google or another host? Assumed: Microsoft 365. Any other mailbox is connected read-only with its own link.

- Does the code go on the original that leaves, or only on the office copy? Assumed: on both, small, in the bottom margin of every page.

- Can the office scanner send its scans to a folder? Assumed: yes, to the office Inbox. If not, scans are attached from a PC or a phone.

- Do consultants or other outsiders work on your drafts? Assumed: yes, through Out for work.

- Which Businesses and document types go in the lists? Assumed: you supply them before week 1.

- May everyone in the office see every Business, and may IT open the papers? Assumed: every Business is open to the whole office, and the admin role runs the system without opening papers.

- Who may create a Business? Assumed: the records owner and the admin. Any staff member can create a Matter.

- May an AI read every paper and mail the signed-in person can see, the Chairman's included? Assumed: yes, in full, through the one API. The Confidential room stays closed to outside AIs.

- Which AI apps may connect to the web app? Assumed: Claude and ChatGPT, in the office's team or business workspaces. Any other tool is for public information only.

- Is the office's ChatGPT on personal accounts or a Business workspace? Assumed: a Business workspace will be taken. Until then the connector runs on Claude and the app's own prompt box.

- Which languages appear in scans? Assumed: mostly English, some Telugu.

- Where is the app hosted? Assumed: its own small server, apart from student-facing apps.

Ticks are remembered in this browser only.

#### Settled on 2 and 3 December 2026

- Whoever did the work marks Final. Nobody approves in the app, and the Chairman has nothing to click.

- Finals keep changing. Small corrections and new revisions follow, each with a change note.

- Revisions stay inside the office. No paper or file that goes out shows a revision or version number.

- Names come from the app's sign-in. Every action is recorded under the person who was signed in to the app.

- The mailboxes are connected. The Chairman's and every office member's, so one prompt pulls from mail and files together.

- Every version has a Print button. The paper is printed from the app, signed and sealed by hand, and its scan goes back onto that same version.

- Prints carry a small code. Every scan of it reaches the web app, and it shows nothing about the version.

- Each final shows where it went. Receiver, date, how it was sent and the proof.

- Word and Excel stay on the one shared Microsoft 365 account. Its files flow into the app, and names come from the app's own sign-in.

- The preview shows who changed what, paragraph by paragraph, and Word shows the same marks.

- Scanned papers are read by OCR, so their words are searchable.

- Claude and ChatGPT reach the web app through one API. Search, fetch, see and manage, each as the signed-in person.

- Fetch gives the whole thing. Full files, full mails and full documents, because nobody can know in advance what will be needed.

### Build notes

For whoever builds the web app: its parts, the one-time Microsoft setup, the API calls, the data it keeps and the limits found in Microsoft's documentation.

#### Parts

| Part | Built with | Job |

| Web app | React, as in ONE DESK | The six screens, the prompt box, viewers for PDFs and images |

| API server | Node.js and TypeScript | Sign-in, access checks, every call to Microsoft Graph and to AI |

| Database | PostgreSQL with full-text search and the pgvector extension | Matters, registers, tag cache, search index, audit log |

| Worker and queue | Node.js with Redis | Sync of files and connected mailboxes, text extraction, OCR, AI calls, nightly backup |

| Vault | One SharePoint site, one document library per room | Files, version history, co-editing |

| Sign-in | The app's own logins: a password and a one-time code from an authenticator app | Every name comes from here, because Word and Excel on every PC share one Microsoft account |

| OCR and conversion | OCRmyPDF with Tesseract, and LibreOffice, on the worker | Searchable PDFs from scans; old .doc and .xls files converted; clean outward PDFs |

| Print and scan-back | A PDF library such as pdf-lib to place the code on each page, and ZXing on the worker to read codes from scans | The print file for any version; matching each scanned page to its print |

| Who changed what | A reader for the tracked-change marks inside .docx files, and a text and cell comparison between saved versions | The changes view in the preview, and the material for change notes |

| AI | One LLM API behind a small adapter | Tag suggestions, prompt parsing, answers, change notes, research |

| The one API | An MCP server on the API server, over https, with OAuth sign-in against the app's own logins | Claude, ChatGPT and the app's own prompt box all call the same tools, with the same checks |

| Notifications | Email, sent the way ONE DESK already sends it | Reminders, the daily Inbox count, notes for the records owner |

Microsoft also sells OCR for SharePoint as a pay-as-you-go service billed through an Azure subscription ( OCR setup ). The worker's own OCR avoids that bill and keeps the text inside the PDF itself.

#### One-time Microsoft 365 setup

Step by step, with the clicks, the commands and a check for each one: Microsoft setup, end to end .

- Create a private SharePoint team site named Chairman's Office, and add the shared office account as a site visitor, which gives it Read everywhere.

- Create a document library per room. On Inbox and Working, stop inheriting permissions and give the shared account Contribute. Records, Library and Legacy keep the site's Read. Take it out of Confidential and out of any limited Business folder, which open only through the app ( library permissions ).

- Add the same columns to every library: Business, Matter, Document type, Status, Party, Document date, Reference number, Revision, Change note, Origin, Checked, Summary. Mark none of them as required.

- Turn versioning on in every library and leave Require check-out off. Set Working to a fixed number of versions with no time limit.

- Register one app in Microsoft Entra ID with the Sites.Selected permission, and give admin consent. People sign in to the web app with its own logins, not with Microsoft.

- Grant that app the write role on this one site with `POST /sites/{siteId}/permissions`. Whoever makes this call needs Sites.FullControl.All, so an admin runs it once ( Selected permissions ).

- For the connected mailboxes, give the app the Application Mail.Read role limited to exactly those mailboxes, the Chairman's and each office member's, with RBAC for Applications in Exchange Online. Keep no tenant-wide mail grant, and keep the Chairman's signed list of connected mailboxes ( application RBAC ).

- Connect the office account once: the admin signs in as that account on the app's settings page and approves file access. From then on the app follows that OneDrive with change tracking ( driveItem: delta ).

- Keep the app's certificate or secret in the server's secret store and set a renewal reminder.

- On each PC, connect the Inbox library, make it the default save place in Word and Excel, and set the person's name in Word, as set out in How to save.

- Save every Word template the app offers with Track Changes switched on.

- Point the office scanner's scan-to-folder at the Inbox, if it has one.

- Choose the short web address that goes inside the printed codes, and never change it.

- Add the web app as a custom connector in the office's Claude and ChatGPT workspaces, and allow only those AI apps in the web app's settings.

#### Filing and indexing, step by step

- A file lands in Inbox, uploaded in the app or noticed by the sync.

- The worker takes its fingerprint (SHA-256) and stops if the same file is already filed.

- It extracts the text: directly from Word, Excel and text PDFs, and by OCR from scans and photos. A scan is saved back as a searchable PDF.

- It splits the text into pages or sections and stores each with a full-text index and an embedding.

- It asks the AI for tags, sender, date, reference number and a one-line summary, returned as structured JSON.

- A person confirms. The app files it in its room and Matter: it copies the file there with its history, checks the fingerprint and removes the Inbox copy. It then renames the file, writes the tags to SharePoint columns and adds the register entry.

- Later edits arrive through the sync and repeat steps 3 and 4 only when the content has changed.

The sync runs every few minutes for each library, and straight after each of the app's own writes. On a 429 or 503 reply it pauses every call for the Retry-After time ( change tracking guidance ). If a saved deltaLink stops working, it runs one full comparison with the vault.

#### Microsoft Graph calls

| Need | Graph operation | Note |

| Create a Business | Create folder, three times | One folder each in Working, Records and Library. A limit to named people is set by the admin in SharePoint |

| Create a Matter folder | Create folder | One folder in Working and one in Records, and one in Library when research is first saved there |

| Put a file in the vault | Upload, or Create upload session for large files | An upload session sends the file in pieces |

| Set or change tags | Update the item's list fields | Tags live in SharePoint columns as well as in the database |

| File a document from Inbox | Copy item into its room with its version history, then delete the Inbox copy | Each room is a library, and Microsoft's move call does not cross libraries ( driveItem: move ). The copy can carry the history ( driveItem: copy ). The app checks the fingerprint before it removes the original, and updates the Microsoft ID it holds for the paper |

| Stamp a final copy | Copy item, into Records | Copies one file or a whole package folder; the app waits for the copy, then renames and tags it |

| Show version history | List versions | Each version carries its time. The name on it is the shared account's, so the app adds the person from its own record |

| Undo a bad save | Restore version | Makes an earlier version the current one |

| Read a file for search and AI | Download file | Only when the content tag (`cTag`) has changed |

| Notice changes made outside the app | Track changes: `GET /drives/{driveId}/root/delta` | Save the new deltaLink after every run |

| Open for editing | The item's `webUrl`, in a new tab | Word and Excel open it under the shared account, so co-editing works. The app records who pressed Open, and when |

| Bring back a deleted file | Restore item | From the recycle bin |

| Pull in the office account's OneDrive | Change tracking: `GET /me/drive/root/delta`, signed in as the office account | Every new or changed file is listed under Needs filing. Filing copies it into the vault, checks the fingerprint, then removes the original |

| Make a print file | Download the version as PDF, then place a code on each page | The print file is kept, so a signed scan can be compared with what was printed |

| Read tracked changes | Download the .docx and read its insert and delete marks | Each mark has an author and a date ( revisions in Open XML ) |

| Read the connected mailboxes | Change tracking for mail: `GET /users/{id}/mailFolders/{id}/messages/delta`, with the app's own identity | One call per folder, and one saved deltaLink per folder ( delta query for messages ) |

| Fill the outward register from sent mail | The same call on Sent Items | An attachment whose fingerprint equals a clean outward copy records who received which revision |

| File a found mail into the vault | Download the message and its attachments, then Upload | The mail becomes a record under its Matter, with an inward number |

The app never changes the inside of a living Word or Excel file. It only moves, copies, tags and reads them, so co-editing and version history stay Microsoft's job. Clean copies and print files are made from a copy ( driveItem reference ).

#### Data the app keeps

**businesses, matters** The two folder levels: short code, kind, owner, who may see it, and open or closed state

**documents** One row per file: Microsoft item ID, room, Matter, type, status, current revision, tags, summary, fingerprint and origin (scan, mail, Word, AI research). For AI research: the tool, the question, who asked and who checked it

**revisions** Each stamped copy: number such as 2.1, change note, the version it was made from, its ID in Records, who stamped it and on whose word, date, superseded flag

**submissions** Where each final went: receiver, date, how it was sent, who took it, their inward or tracking number and the proof, so holders of an old final can be flagged

**prints, print_pages** Each print copy: the exact version it was made from, who printed it and when, a random key for each page, whether the code was switched off, and the print file's fingerprint

**scans, code_scans** Each signed or acknowledged scan with the print it belongs to, pages found and missing, and whether anything was changed by hand. Also every opening of a printed code: the time, and the person if signed in

**sessions, changes** Who opened which file from the app and for how long. Each change found in a file: paragraph or cell, old and new text, the name, the time, and whether the name came from Word's tracked change or from the session

**register_entries** Inward and outward numbers, date, party, subject, linked document, owner, due date, where the paper is kept

**outward_copies** Each clean copy made for outside: its fingerprint, the revision it came from, its reference number and date

**chunks** The text of each page, section or mail message, with its full-text index and embedding

**mailboxes, mail** Each connected mailbox with who may see it and its start date. One row per message, keyed by its internet message ID so a mail in five mailboxes is one result, with folder, sender, date, subject and a hidden flag

**users, roles** Each person's app login, the name shown on stamps, the name set in Word on their PC, their role, and who may open Confidential

**audit_log** Who did what to which document, and when

**connections, api_calls** Which person connected which AI app, when, and whether it is switched off. Every call made through an AI: the person, the AI app, the job, the paper, whether it went in full or in parts, and the time

**sync_state, jobs** The saved deltaLink for each library, and each filing job with its step and any error

Files are never stored in the database. If it is lost, tags and change notes come back from SharePoint columns and text is extracted again; only registers, submissions, prints, sessions and the audit log depend on the nightly backup. Mail text is read again from the mailboxes.

Register numbers run per financial year, such as `IN/2026-27/0001`, and are never reused. Times are stored in UTC and shown in Indian time.

#### The one API

**search** A question and optional filters in; papers, mails and register entries the person may see out, each with its place, status and revision

**fetch** A paper or a mail in; its whole text out, starting with a line that gives status, revision and source. Excel comes as every sheet with cell addresses; a mail comes with its attachment list. A long text comes in numbered parts with a cursor

**see** A paper in; its file card out: versions, finals, who changed what, prints and where each final went

**save_note, file_item, tag, record_submission** The four manage actions. Each one names the person, the AI app and the Matter, and the AI app asks the person to confirm before it runs

- It is an MCP server on the API server, at one https address on the standard port ( custom connectors ).

- Sign-in is OAuth against the app's own logins, so each token belongs to one person. Switching off a login ends every connection that person made.

- The tools call the same server routes as the screens. There is no second set of rules to keep in step.

- No tool stamps, deletes, moves, sends or changes rights, and none reaches the Confidential room.

- The admin keeps a list of AI apps that may connect. A connection from any other app is refused.

- Every call is written to the log with the person, the AI app, the tool and the paper. A daily count far above a person's usual raises a flag.

#### AI wiring

**suggestTags** Text of a new file plus the allowed lists in; Business, Matter, type, party, date, reference number, summary and a plain file name out, as JSON

**parseQuestion** The typed prompt in; filters, keywords, places to search and whether an answer is wanted out

**answer** The question and the top passages the user may see in; a short answer with the passages it used out, or a plain no-source-found

**summariseChanges** The text of two revisions in; the one-line change note and a short list of what changed out

**readStamp** The image of an acknowledged copy in; the date and inward number on the Received stamp out, as a suggestion a person confirms

**research** A question in; an answer with its web sources out, saved to the Library on request. Built only if the AI service can search the web

- Search inside the vault is hybrid: SQL filters, then PostgreSQL full-text rank and embedding similarity merged into one ranking.

- Each place is searched in parallel and the results are merged with a label for where each lives.

- Tags from `suggestTags` are checked against the allowed lists. An unknown value is dropped, not invented.

- Results are stored by file fingerprint, so a file goes to the AI once.

- Embeddings come from the provider's embedding endpoint or an open-source model on the worker. The model name is stored with each vector, so a change of model triggers a re-index.

- Every server route checks the role, the Business limit, the mailbox limit and the Confidential flag before it acts, and before any text reaches the AI. The one API runs through the same routes, so Claude and ChatGPT get exactly the same checks.

- AI and Microsoft keys stay on the server and never reach the browser.

#### Limits to know

| Limit | Effect | What the design does |

| Microsoft's search covers only the signed-in person's own mailbox ( message search ) | Nobody else could find the Chairman's or a colleague's mail that way | The app reads and indexes the connected mailboxes itself |

| Change tracking for mail works one folder at a time ( delta query for messages ) | A mailbox with many folders needs many calls | The worker walks the folder list and keeps one deltaLink per folder |

| A shared mailbox without a licence is limited to 50 GB ( shared mailbox ) | A leaver's large mailbox cannot simply be converted and left | The admin trims it or keeps a licence on it |

| Microsoft's search lists broad scopes such as Files.Read.All, and the one-site permission is not among them ( Search API ) | The app cannot search the vault with its narrow permission | The vault has the app's own index, and Microsoft's search is not used |

| Graph converts a file to PDF only up to 2 MB ( format conversion ) | Too small for a DPR | For a larger file, staff save the PDF from Word and attach it when they mark Final or print |

| A Graph preview link acts with the caller's permissions ( preview ) | A passed-on link would show the file | PDFs and images are served by the app after its own access check; Word and Excel open under the shared account on an office PC |

| Sites.Selected gives no access until a role is granted on the site | The app is refused | Setup step 6 |

| A version's download link lasts about one hour ( driveItemVersion ) | A stored link stops working | Links are fetched when needed and never saved |

| A synced library turns read-only on the PC when it requires check-out or has required columns ( sync ) | Files saved into the Inbox folder would not upload | The Inbox has no required columns and no check-out; the app adds the tags at filing |

| Site members get the Edit level by default, which includes deleting libraries ( permission levels ) | Staff could remove a room | The shared account is a site visitor with Read. Inbox and Working add Contribute through their own permissions |

| ChatGPT takes a custom connector only in Business, Enterprise and Edu workspaces ( MCP in ChatGPT ) | A personal ChatGPT account cannot reach the web app | Decision on the ChatGPT plan. Claude and the app's own prompt box work meanwhile |

| Claude calls a connector from Anthropic's servers, and only on the standard https port ( custom connectors ) | An address inside the office network cannot be reached | The web app runs on a public https address |

| An AI app may limit how much one reply can carry | A long document could arrive cut short | Fetch sends numbered parts, says how many there are, and never cuts without saying so |

| Text fetched by an AI app is kept by that AI company under its own terms | On personal plans it may be used to train models | Office work runs in team or business workspaces, and Confidential is closed to outside AIs |

| Every PC uses one Microsoft account | Version history, Excel's Show Changes and Word's cursors all show the same name | Names come from the app's logins, the Word user name on each PC and the app's record of who opened what |

| Word writes its User name setting on tracked changes when Always use these values is ticked ( Word options ) | Without it, every change carries the shared account's name | Set once on each PC, for each Windows user |

| Microsoft's licensing guidance asks for a licence for each user account that uses the apps ( licensing guidance ) | One account used by five or six people does not match that | Decision 2: an account for each person |

| A personal Microsoft account has no SharePoint, and its plan is for personal use ( use terms ) | No rooms with different locks, and no app-only access | Decision 1. If the account is personal, Records are also kept in the app's own storage |

| AutoSave adds a version about every 10 minutes | History is not keystroke by keystroke | Stamped copies mark the moments that matter |

| Automatic version limits thin out old versions | A draft from last year may be gone | Working uses a fixed count, and finals are stamped copies |

Check first: some Graph reference pages list only broad scopes and do not mention Sites.Selected. Steps 8.3 and 10.5 of the Microsoft setup prove upload, versions, tags, a copy across rooms and change tracking with the one-site key, before any screen depends on them. Step 10.2 there makes a tracked change in one file from two PCs and confirms that Word shows the two names.

### Sources

Microsoft pages read for this plan on 2 and 3 December 2026. The setup steps are on their own page: Microsoft setup, end to end .

- driveItem: copy

- driveItem: move

- Plan version storage for document libraries

- OneDrive retention and deletion

- SharePoint and OneDrive data resiliency

- Collaborate on Excel workbooks with co-authoring

- What is AutoSave?

- Troubleshoot co-authoring Word documents

- Overview of Selected permissions in OneDrive and SharePoint

- driveItem resource type

- driveItemVersion resource type

- driveItem: preview

- Download a file in another format

- Use the Microsoft Search API to query data

- Search Outlook messages with the Microsoft Search API

- RBAC for Applications in Exchange Online

- Understanding permission levels in SharePoint

- Customize permissions for a SharePoint list or library

- Change the permissions on a subfolder

- About the SharePoint Administrator role in Microsoft 365

- Sync SharePoint and Teams files with your computer

- Customize the save experience in Office

- Get incremental changes to messages in a folder

- Convert a user mailbox to a shared mailbox

- Remove hidden data and personal information by inspecting documents

- Best practices for discovering files and detecting changes at scale

- Set up and manage optical character recognition

- Word options (General)

- Change the author name for documents, presentations, or workbooks

- Track changes in Word

- Show changes made in a workbook

- Understand subscriptions and licenses in Microsoft 365 for business

- Microsoft 365 apps licensing guidance

- Microsoft 365 Family and Personal use terms

- driveItem: delta

- Accept all revisions in a word processing document

- Claude: custom connectors using remote MCP

- ChatGPT: developer mode and MCP apps

- ChatGPT: data controls

- ChatGPT: how data is handled in consumer and business plans

- Claude: is my data used for model training?

- Anthropic: updates to consumer terms
