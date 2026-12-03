# Microsoft 365 setup for the Chairman's Office app

> A text copy of the interactive setup page (3 December 2026). The page is the master: it fills your names into every command. Its Part 11, the handover sheet, lists the values this app's .env needs.

Chairman's Office Microsoft Setup

-

-

-

Chairman's Office document system
Microsoft setup as of 3 December 2026 Open the plan

## Microsoft setup, end to end

Everything to do in Microsoft 365 before the web app is built, in the order to do it. Parts 1 to 6 put the vault to work with no code. Parts 7 to 11 make Microsoft ready for the web app and end with the sheet web development starts from.
Tick a step when its check passes. Each tick takes a dated stamp, and the page keeps count.
Assumed The shared office account is a work or school account. Step 1.1 settles that in two minutes, and a red box says what to do if it is a personal one.

- Tenant admin holds the admin roles and does most of Parts 2 to 4 and 7 to 9.
- IT is you: the checks, the names, the templates, the proof tests and the handover.
- Each PC is done at every office PC, once for each person.
Allow about half a day of the admin's time for Parts 2 to 4 and 7 to 9, and a quarter of an hour at each PC. These are my rough estimates.

Not started 0 of 42

### The register

- 1 Before you start 0/6
- 2 The site 0/3
- 3 The rooms and their tags 0/5
- 4 The locks 0/4
- 5 First folders, old files and templates 0/3
- 6 Each PC 0 PCs
- 7 The app's identity 0/5
- 8 The one site 0/3
- 9 Mailboxes 0/5
- 10 Proof before code 0/6
- 11 The handover sheet 0/1
The double red line is the day the vault goes live. Everything under it is for the web app.

Everyone Tenant admin IT Each PC Hide done
0 of 42 done Next open step Save now

### Names and IDs

Type your own names here once. Every command and address on this page then shows them, and each block can be copied as it stands. The IDs are collected at the steps that produce them.
Never type a password or the client secret on this page. Ticks and IDs are kept in this browser. Anyone you make a Contributor or an Editor of this page can read and change what is typed here.

Tenant name The first part of your SharePoint address. For contoso.sharepoint.com it is contoso. Site address The last part of the vault's web address. No spaces. Shared office account The sign-in every office PC uses for Word and Excel. Admin sign-in The account that holds the admin roles. Name for the app in Microsoft How the web app is listed in Microsoft Entra. Web app address Where the web app will live. It goes into the sign-in return address and every printed code. Mailbox tag One word that marks the connected mailboxes in Exchange.
Create the sixth room, Confidential For papers only the Chairman and one or two others may see. The mailboxes are in Microsoft 365 Untick it if mail is with Google or another host. Part 9 then drops out.
Clear all ticks

1

### Part 1: Before you start

Four checks, a handful of names and the admin's PC made ready. Nothing is created yet.
0 of 6 done

- Done step 1.1

#### 1.1Find out which kind of account the office uses

IT Word on any office PC, then a browser
Done
- In Word, select File , then Account . Under Product Information , read the product name and the email it belongs to.
- In a browser, sign in to microsoft365.com with that account. Open the app launcher, the square of dots at the top left, and look for SharePoint . It can sit under more apps.

| You see | The account is | Next |

| SharePoint is in the list, and the email is on your own domain | A work or school account | Carry on with 1.2 |

| No SharePoint, or an email at outlook.com, hotmail.com or gmail.com | A personal Microsoft account | Stop, and read the red box under this part |

Check You can name the account type, and the email every PC uses is in the Shared office account box above.
Microsoft: What version of Office am I using? , work, school and personal accounts

- Done step 1.2

#### 1.2Find the person who holds the admin roles

IT Your own organisation
Done Three roles are needed. In a small tenant one Global Administrator holds all of them.

| Role | Needed for |

| SharePoint Administrator | Parts 2 to 4: the site, its rooms and its locks |

| Privileged Role Administrator or Global Administrator | Part 7: admin consent for the app |

| Exchange Organization Management | Part 9: the mail role, if the mailboxes are in Microsoft 365 |

The scripts in Parts 3 and 8 sign in with rights over SharePoint sites. The simplest route is one Global Administrator doing Parts 2 to 4 and 7 to 9 in one sitting.
Check That person opens admin.microsoft.com and, under Admin centers , sees SharePoint, Exchange and Microsoft Entra. Their sign-in is in the Admin sign-in box above.
Microsoft: SharePoint Administrator role , who can grant admin consent , roles for application RBAC

- Done step 1.3

#### 1.3Keep the shared account out of the admin seat

Tenant admin Microsoft 365 admin center, Users, Active users
Done
- Open the shared account, office@yourdomain.in . Under Roles it must show no admin role.
- If the shared account is the only admin today, create a separate admin account first and move the role to it.
- Keep two admin accounts with two different people, each with its own second sign-in step.
Why Every PC knows the shared password. If that account were an admin, anyone at any PC could undo the locks set in Part 4.
This step is my advice. Microsoft does not require it.
Check The shared account has no admin role, and the admin is a different account.

- Done step 1.4

#### 1.4Check what the subscription includes

Tenant admin Microsoft 365 admin center
Done
- Open Billing , then Your products . Note the plan name and the number of licences.
- Open Users , Active users , the shared account, then Licenses and apps . SharePoint and the Microsoft 365 desktop apps are switched on.
- Select Show all , then Admin centers , then SharePoint . It opens.
Plan name and number of licences
Storage for all SharePoint sites together is 1 TB plus 10 GB for each licence. Microsoft licenses the apps for each person who uses them; that is Decision 2 in the plan and does not block this setup.
Check The SharePoint admin center opens, and the plan name is written here.
Microsoft: SharePoint limits , Microsoft 365 apps licensing guidance

- Done step 1.5

#### 1.5Fix the names before anything is created

IT Names and IDs, at the top of this page
Done
- Site address becomes the last part of the vault's web address, .../sites/ ChairmansOffice . No spaces. It is hard to change later.
- Web app address goes into the sign-in return address in step 7.3 and into every printed code. Choose it once and keep it.
- Name for the app and Mailbox tag are labels. Plain words without spaces or punctuation work best.
Check Every box in Names and IDs is filled. In the commands further down, your names have replaced the red words.

- Done step 1.6

#### 1.6Get the admin PC ready

Tenant admin Windows PowerShell on the admin's PC
Done
- Open the Start menu, type PowerShell and open Windows PowerShell .
- Paste one block at a time and press Enter. Wait for the prompt to return before the next block. Answer Y if it asks whether to trust the PowerShell Gallery.
Windows PowerShell Copy
`Set-ExecutionPolicy -Scope CurrentUser -ExecutionPolicy RemoteSigned`

Windows PowerShell Copy
`Install-Module Microsoft.Graph.Authentication -Scope CurrentUser`

Windows PowerShell Copy
`Install-Module ExchangeOnlineManagement -Scope CurrentUser`

Windows PowerShell Copy
`Get-Module -ListAvailable -Name 'Microsoft.Graph.Authentication','ExchangeOnlineManagement' | Select-Object -Property 'Name','Version'`

Check The last block lists each module with a version number.
Microsoft: Microsoft Graph PowerShell sign-in , Exchange Online PowerShell

No steps to show here with the current filter.

#### If step 1.1 shows a personal account

A personal Microsoft account has no SharePoint, no admin center and no way to let an app into one site only. The rooms with different locks cannot be built on it.

- Ask whether the university already has a Microsoft 365 tenant. The office can be one site inside it, and the shared account becomes an account in that tenant.
- If there is none, take a Microsoft 365 business plan that includes SharePoint for the office, then start again at step 1.2.
- Tell me which of the two it is before going further. The plan keeps a fallback for a personal account, with Records held in the web app's own storage, and Parts 2 to 9 here do not apply to it.

2

### Part 2: The site

One private SharePoint site is the vault. No other place in Microsoft 365 holds office files.
0 of 3 done

- Done step 2.1

#### 2.1Create the site

Tenant admin SharePoint admin center, Sites, Active sites
Done
- Select Create , then Browse more sites , and choose the team site that comes without a Microsoft 365 group. If your screen offers only Team site , use it and set its privacy to Private .
- Site name: Chairman's Office . Site address: ChairmansOffice .
- Owner or primary administrator: the admin account. Leave the shared account out for now.
Why A group brings a mailbox, a calendar and a members list of its own. The vault needs none of them, and fewer parts leave fewer ways in.
Check https:// yourtenant .sharepoint.com/sites/ ChairmansOffice opens for the admin.
Microsoft: Create a site

- Done step 2.2

#### 2.2Close the site to outsiders

Tenant admin SharePoint admin center, Sites, Active sites
Done
- Select the site. Open the Settings tab, then More sharing settings .
- Choose Only people in your organization , then Save .
Why Nothing leaves the office from SharePoint. Outward copies leave from the web app, with no revision number on them.
Check The site's sharing setting reads Only people in your organization.
Microsoft: Change the sharing settings for a site

- Done step 2.3

#### 2.3Let the shared account in, to read only

Tenant admin SharePoint admin center, Sites, Active sites
Done
- Select the site, then Membership on the command bar.
- Under Site visitors , add office@yourdomain.in , then Save .
- Leave Site owners and Site members without it.
Why Visitors can read. Members get the Edit level, which includes deleting whole libraries. The right to add and change files is given room by room in Part 4.
Check On an office PC the site opens, and Site visitors lists the shared account.
Microsoft: site membership in the admin center , permission levels

No steps to show here with the current filter.

3

### Part 3: The rooms and their tags

Five libraries, one for each room, and the same twelve tag columns in each. A script does it in a few minutes, and the clicks are given beside it.
0 of 5 done

- Done step 3.1

#### 3.1Sign in to Microsoft Graph and find the site

Tenant admin Windows PowerShell
Done Windows PowerShell Copy
`Connect-MgGraph -Scopes 'Sites.FullControl.All','Sites.Manage.All'`

A browser window opens. Sign in with the admin account. On the permissions screen leave Consent on behalf of your organization unticked, then select Accept .
Windows PowerShell Copy
`$g = 'https://graph.microsoft.com/v1.0'
$site = Invoke-MgGraphRequest -Method GET -Uri ($g + '/sites/ yourtenant .sharepoint.com:/sites/ ChairmansOffice ' + '?$select=id,displayName,webUrl')
$siteId = $site.id
$siteId`

Paste the site ID it prints
Check It prints one line in three parts with commas between them, starting with yourtenant .sharepoint.com.
Keep this PowerShell window open until step 8.2. If it gets closed, run both blocks again before carrying on.
Microsoft: get a site by its address , Microsoft Graph PowerShell sign-in

- Done step 3.2

#### 3.2Create the rooms

Tenant admin The same PowerShell window
Done Windows PowerShell Copy
`$rooms = 'Inbox','Working','Records','Library','Legacy'
foreach ($r in $rooms) {
$body = @{ displayName = $r; list = @{ template = 'documentLibrary' } } | ConvertTo-Json -Depth 4
try {
Invoke-MgGraphRequest -Method POST -Uri ($g + '/sites/' + $siteId + '/lists') -Body $body -ContentType 'application/json' | Out-Null
Write-Host ('made ' + $r)
} catch {
Write-Host ('NOT MADE ' + $r + ' ' + $_.Exception.Message)
}
}`

| Room | Holds | Staff at the PCs may |

| Inbox | New arrivals not yet filed | Add and change |

| Working | Live Word and Excel drafts | Add and change |

| Records | Stamped copies and letters received | Read |

| Library | Research and reference | Read |

| Legacy | The old files, as they are | Read |

| Confidential | Papers for the Chairman and one or two others | Nothing |

The same by hand
On the site's home page select New , then Document library . Type the room's name and select Create . Repeat for each room.

Check The script prints made for every room, and Site contents on the site shows them. The sixth room is switched on or off in Names and IDs.
Microsoft: create a list , create a document library

- Done step 3.3

#### 3.3Add the twelve tags to every room

Tenant admin The same PowerShell window
Done Windows PowerShell Copy
`$names = 'Inbox','Working','Records','Library','Legacy'
$lists = (Invoke-MgGraphRequest -Method GET -Uri ($g + '/sites/' + $siteId + '/lists')).value | Where-Object { $names -contains $_.displayName }
$cols = @(
@{ name = 'coBusiness'; label = 'Business'; kind = 'text' },
@{ name = 'coMatter'; label = 'Matter'; kind = 'text' },
@{ name = 'coDocType'; label = 'Document type'; kind = 'text' },
@{ name = 'coStatus'; label = 'Status'; kind = 'text' },
@{ name = 'coParty'; label = 'Party'; kind = 'text' },
@{ name = 'coDocDate'; label = 'Document date'; kind = 'date' },
@{ name = 'coRefNo'; label = 'Reference number'; kind = 'text' },
@{ name = 'coRevision'; label = 'Revision'; kind = 'text' },
@{ name = 'coChangeNote'; label = 'Change note'; kind = 'note' },
@{ name = 'coOrigin'; label = 'Origin'; kind = 'text' },
@{ name = 'coChecked'; label = 'Checked'; kind = 'text' },
@{ name = 'coSummary'; label = 'Summary'; kind = 'note' }
)
foreach ($l in $lists) {
foreach ($c in $cols) {
$def = @{ name = $c.name; displayName = $c.label; required = $false }
if ($c.kind -eq 'date') { $def.dateTime = @{ format = 'dateOnly' } }
elseif ($c.kind -eq 'note') { $def.text = @{ allowMultipleLines = $true; linesForEditing = 6; textType = 'plain' } }
else { $def.text = @{ allowMultipleLines = $false; maxLength = 255 } }
try {
Invoke-MgGraphRequest -Method POST -Uri ($g + '/sites/' + $siteId + '/lists/' + $l.id + '/columns') -Body ($def | ConvertTo-Json -Depth 4) -ContentType 'application/json' | Out-Null
Write-Host ('added ' + $l.displayName + ' / ' + $c.label)
} catch {
Write-Host ('SKIPPED ' + $l.displayName + ' / ' + $c.label + ' ' + $_.Exception.Message)
}
}
}`

| Tag | Name the app writes to | Kind | Filled |

| Business | `coBusiness` | Text | At filing |

| Matter | `coMatter` | Text | At filing |

| Document type | `coDocType` | Text | At filing |

| Status | `coStatus` | Text | At filing, then by the stamp |

| Party | `coParty` | Text | By the app |

| Document date | `coDocDate` | Date | By the app |

| Reference number | `coRefNo` | Text | By the app |

| Revision | `coRevision` | Text | By the stamp |

| Change note | `coChangeNote` | Several lines | By the stamp |

| Origin | `coOrigin` | Text | By the app |

| Checked | `coChecked` | Text | By a person, for AI research |

| Summary | `coSummary` | Several lines | By the app |

Why No tag is marked Required. A required column turns the Inbox folder on the PCs read-only. The app fills the tags when a paper is filed; until then the Business and Matter folders carry the meaning.
Check The script prints added 60 times. A SKIPPED line names a tag to add by hand in that room's Library settings .
Microsoft: create a column in a list , column definition , required columns and sync

- Done step 3.4

#### 3.4Check versions and check-out in every room

Tenant admin Each library on the site
Done
- Open the room. Select Settings , the gear, then Library settings , More library settings and Versioning settings .
- Content approval: No . Version history: on, with major versions. Require check out: No . Select OK .
- In Working , keep a fixed number of versions with no time limit. 500 is a sound start.
The exact commands for Working
Windows PowerShell Copy
`Install-Module Microsoft.Online.SharePoint.PowerShell -Scope CurrentUser`

Windows PowerShell Copy
`Connect-SPOService -Url 'https:// yourtenant -admin.sharepoint.com'`

Windows PowerShell Copy
`Set-SPOListVersionPolicy -Site 'https:// yourtenant .sharepoint.com/sites/ ChairmansOffice ' -List 'Working' -EnableAutoExpirationVersionTrim $false -MajorVersionLimit 500 -ExpireVersionsAfterDays 0
Get-SPOListVersionPolicy -Site 'https:// yourtenant .sharepoint.com/sites/ ChairmansOffice ' -List 'Working'`

Why Automatic limits thin out old versions as they age. A draft reopened after months should still show how it grew. Finals do not depend on this: each one is a stamped copy in Records.
Check No room asks for check-out or approval, and Working shows a fixed count with no expiry.
Microsoft: versioning settings , plan version storage , version limits on a library

- Done step 3.5

#### 3.5Write down each room's ID

Tenant admin IT The PowerShell window from 3.1
Done Windows PowerShell Copy
`foreach ($l in $lists) {
$d = Invoke-MgGraphRequest -Method GET -Uri ($g + '/sites/' + $siteId + '/lists/' + $l.id + '/drive' + '?$select=id')
Write-Host ($l.displayName.PadRight(14) + $d.id)
}`

Inbox Working Records Library Legacy Confidential

Why The web app finds each room by this ID. Renaming a room later does not change it.
Check Every room has its ID pasted here.

No steps to show here with the current filter.

4

### Part 4: The locks

The site gives staff the right to read. Two rooms add the right to add and change. That is the whole lock, and it is why a stamped copy in Records cannot be altered from any PC.
0 of 4 done

- Done step 4.1

#### 4.1Inbox: let staff add and change files

Tenant admin The Inbox library on the site
Done
- Open Inbox . Select Settings , Library settings , More library settings , then Permissions for this document library .
- Select Stop Inheriting Permissions and confirm.
- Select Grant Permissions and enter office@yourdomain.in . Open Show options , set Select a permission level to Contribute , then select Share .
Why The box offers Edit first, and Edit includes changing the library itself. Contribute covers adding, changing and deleting files, which is all the Inbox needs.
Check The permissions page lists the shared account with Contribute.
Microsoft: customize permissions for a library , permission levels

- Done step 4.2

#### 4.2Working: the same three clicks

Tenant admin The Working library on the site
Done Repeat step 4.1 in Working .
Check Working's permissions page lists the shared account with Contribute.

- Done step 4.3

#### 4.3Records, Library and Legacy: confirm they stay read-only

Tenant admin Each of the three libraries
Done
- Open each one's permissions page the same way.
- It says the library inherits permissions from its parent. Change nothing.
Why Staff read these rooms from Word and the browser. Papers enter them through the web app, and through the admin account until the app exists.
Check All three inherit, and the shared account reaches them only as a visitor with Read.

- Done step 4.4

#### 4.4Confidential: take the shared account out

Tenant admin The Confidential library on the site
Done
- Open Confidential , go to its permissions page and select Stop Inheriting Permissions .
- Tick the site's Visitors group, then select Remove User Permissions .
- Leave the Owners group in place.
Why Only the admin and the web app can then reach this room. The app opens it for the people the Chairman names.
Check On an office PC, Confidential is missing from Site contents .
Microsoft: customize permissions for a library

- Done step 4.5

#### 4.5Prove the locks from an office PC

IT A browser on any office PC, signed in as the shared account
Done
| Try this | Expected |

| Drop a file into Inbox | It uploads |

| In Working select New, Word document, type a line and close it | It saves |

| Upload a file into Records, Library and Legacy | There is no Upload button, or the upload is refused |

| Delete a file in Legacy | Delete is not offered |

| Open Confidential by its address | Access is refused |

| Create a new library from the site's home page | New does not offer it |

Check Every line behaves as expected. Then delete the test files from Inbox and Working.

No steps to show here with the current filter.

5

### Part 5: First folders, old files and templates

Enough structure for work to start in the vault this week.
0 of 3 done

- Done step 5.1

#### 5.1Create the first Business and Matter folders

IT The Working library, from any office PC
Done
- In Working select New , then Folder , and name it after a Business, such as SMRU.
- Inside it, create one folder for each live Matter, such as Hostel Block DPR.
- Use plain names, with no date, no version number and no "final".
Why A Matter is one task, project or deal, like one physical office file. The web app later creates the matching folders in Records and Library by itself.
Check Working shows Business, then Matter: two levels and no deeper.

- Done step 5.2

#### 5.2Copy the old files into Legacy

Tenant admin The Legacy library, signed in as the admin
Done
- Open Legacy and use Upload , then Folder , for each old folder, as it is.
- Do not tidy or rename anything on the way in.
Why Nothing stays outside the vault, and staff can read every old file straight away. Each active Matter is filed properly later, as it is touched.
Check The old folders show in Legacy. A staff PC can open a file there and cannot change it.

- Done step 5.3

#### 5.3Save each Word template with Track Changes on

IT Tenant admin Word, then the Library room
Done
- Open the template in Word. On the Review tab select Tracking , Track Changes , then For Everyone .
- Save it as a .docx file. Signed in as the admin, upload it to a folder named Templates in Library .
- Leave Lock Tracking alone for now. Step 10.2 says when it is safe to add.
Why A copy of the template starts with tracking already on, so Word records who changed which words. Staff read the templates from Library and cannot alter them.
Until the web app exists, staff open a template from Library and use Save a Copy into the Matter folder in Working. The app's New document button replaces that.
Check Open a template and type a word. It shows as a tracked insertion.
Microsoft: Track changes in Word

No steps to show here with the current filter.

6

### Part 6: Each PC

Five settings on every office PC, once for each person who uses it. Allow about a quarter of an hour a PC.
No PC listed yet

- PC

#### 6.1Sign Word, Excel and OneDrive in to the shared account

Each PC Word, and the OneDrive icon near the clock

- In Word select File , then Account . The shared account is the one signed in.
- The OneDrive cloud icon near the clock is signed in with the same account.
- Open OneDrive Settings , the Sync and backup tab, then Manage backup . Turn Desktop, Documents and Pictures off.
Why With one account on every PC, folder backup pours every PC's Desktop into the same OneDrive. Each person then finds everyone else's desktop files on their own.
Microsoft: folder backup in OneDrive

- PC

#### 6.2Connect the Inbox folder

Each PC A browser, then File Explorer

- Open the site and then Inbox . Select Sync and let it open OneDrive.
- In File Explorer the folder appears under your organisation's name, as Chairman's Office - Inbox.
- Use Sync on every PC. Leave Add shortcut to My files unused for the Inbox, because Microsoft's sync app refuses one while the other is active.
Why Sync is set on each PC by itself, so a slip on one PC cannot remove the folder from the others. Only the Inbox is connected this way. Working and Records are opened from the site, and later from the app, so nobody rearranges them by hand.
Microsoft: sync SharePoint files , Sync and Add shortcut together

- PC

#### 6.3Make the Inbox the place Word and Excel save to

Each PC Word, then Excel

- In Word select File , Options , then Save . Tick Save to Computer by default .
- In Default local file location , paste the Inbox folder's path, copied from the address bar of File Explorer.
- Do the same in Excel. The setting is separate in each program.
Microsoft: save settings in Office

- PC

#### 6.4Give Word the person's own name

Each PC Word

- In Word select File , Options , then General .
- Under User name , type the person's own name and initials.
- Tick Always use these values regardless of sign in to Office .
Why Every PC is signed in to the same account. Without this tick, every tracked change and comment carries that account's name. The setting covers every Office program for this Windows user.
Microsoft: Word options, General

- PC

#### 6.5Run the test on this PC

Each PC Word and a browser

- Open Word, type a line and press Save. The Save window opens in the Inbox folder. Name the file test and the PC's name, then close it.
- In the browser the file appears in Inbox within a minute.
- Open it from the browser with Open in app . AutoSave shows On. Type a word with Track Changes on: the change carries the person's name.
- Delete the test file.
Microsoft: What is AutoSave?

No steps to show here with the current filter.

#### The PC sheet

One line for each office PC. On a PC that two people share, give each person their own Windows sign-in and their own line.
PC or person Add to the sheet

No PC is listed yet. Add the first one above, then tick its five checks as you do them.

- Scanner: if the office scanner can save to a folder on a PC, point it at that PC's Inbox folder. Scans then reach the vault by themselves.
- Pin the site in each browser now. The web app takes that place later.
- Word's own Mark as Final is not the stamp. It blocks two people from editing together, so leave it unused.

Vault live

### From here the office works in the vault

New papers start in Working, stray files go to the Inbox, and old files are read in Legacy. Parts 7 to 11 change nothing about how staff work. They prepare Microsoft for the web app.

7

### Part 7: The app's identity

The web app gets its own identity in Microsoft Entra, with the smallest set of permissions that does the job.
0 of 5 done

- Done step 7.1

#### 7.1Register the app

Tenant admin entra.microsoft.com, Entra ID, App registrations
Done
- Select New registration . On older screens the path reads Identity, Applications, App registrations.
- Name: Chairman Office Vault . Supported account types: Accounts in this organizational directory only . Leave Redirect URI empty. Select Register .
- On Overview , copy Application (client) ID and Directory (tenant) ID .
Application (client) ID Directory (tenant) ID
Check Both IDs are pasted here, and each is marked as looking right.
Microsoft: register an application

- Done step 7.2

#### 7.2Give it exactly these permissions

Tenant admin The app registration, API permissions
Done
- Select Add a permission , Microsoft Graph , Application permissions . Tick Sites.Selected and select Add permissions .
- Select Add a permission , Microsoft Graph , Delegated permissions . Tick Files.ReadWrite and offline_access and select Add permissions . User.Read is already listed.
- Select Grant admin consent for your organisation and confirm.

| Permission | Kind | What it lets the app do |

| Sites.Selected | Application | Work in the one site it is granted in Part 8. On its own it opens nothing |

| Files.ReadWrite | Delegated | Follow the shared account's OneDrive, after that account signs in once on the app's settings page |

| offline_access | Delegated | Keep that connection alive without a fresh sign-in each time |

| User.Read | Delegated | See which account signed in |

Leave these out: Mail.Read, Sites.Read.All, Sites.ReadWrite.All and Files.ReadWrite.All. Granted here, the first opens every mailbox in the organisation and the others open every site.
Check Four lines, each marked as granted for your organisation, and no others.
Microsoft: Selected permissions , grant admin consent , change tracking permissions

- Done step 7.3

#### 7.3Add the sign-in return address

Tenant admin The app registration, Authentication
Done
- Select Add a platform , then Web .
- Redirect URI: https://office.yourdomain.in/auth/microsoft/callback . Select Configure .
- Add a second one for the builder's own PC: http://localhost:3000/auth/microsoft/callback .
- Leave the implicit grant boxes unticked.
Why After the shared account signs in, Microsoft sends the browser back to this address and to no other. The path shown is the one the web app will use. If the builder picks another, change it here to match.
Check Both addresses are listed under Web.
Microsoft: register an application

- Done step 7.4

#### 7.4Create the secret and put it away

Tenant admin The app registration, Certificates & secrets
Done
- Select Client secrets , then New client secret . Description: web app server. Expiry: 12 months. Select Add .
- Copy the Value now. It is never shown again after you leave the page.
- Store it in a password manager or in the server's secret store, in one place only.
- Put a reminder in two people's calendars, 30 days before it expires.
It expires on It is kept in
Never paste the secret into this page, an email or a chat.
Why Microsoft allows a secret to last up to 24 months and recommends under 12. For production it recommends a certificate over a secret, so plan that switch for go-live.
Check The expiry date and the place are written here, and the Value is in that place.
Microsoft: add a client secret

- Done step 7.5

#### 7.5Limit the sign-in to the shared account

Tenant admin entra.microsoft.com, Entra ID, Enterprise apps, All applications
Done
- Open Chairman Office Vault . Under Properties , set Assignment required? to Yes and select Save .
- Open Users and groups , select Add user/group , pick office@yourdomain.in and select Assign .
- On Overview , copy the Object ID .
Enterprise application Object ID
Why Only the assigned account can then use the OneDrive connection. This Object ID belongs to the enterprise application and differs from the one on the App registrations page. Exchange asks for this one in Part 9.
Check Users and groups lists one account, and the Object ID is pasted here.
Microsoft: restrict an app to a set of users

No steps to show here with the current filter.

8

### Part 8: The one site

Sites.Selected opens nothing until a site says so. This part makes the vault say so, and proves that no other site does.
0 of 3 done

- Done step 8.1

#### 8.1Grant the write role on the vault

Tenant admin The PowerShell window from step 3.1
Done Windows PowerShell Copy
`$body = @{
roles = @('write')
grantedToIdentities = @(@{ application = @{ id = ' PASTE-CLIENT-ID '; displayName = ' Chairman Office Vault ' } })
} | ConvertTo-Json -Depth 5
Invoke-MgGraphRequest -Method POST -Uri ($g + '/sites/' + $siteId + '/permissions') -Body $body -ContentType 'application/json'`

Why The write role lets the app add, change, copy, tag and delete files in the rooms. Start with it, and raise it only if a proof test in Part 10 shows it falls short.
Check The reply shows the role write and the name of your app.
Microsoft: Selected permissions

- Done step 8.2

#### 8.2Read back what the site has granted

Tenant admin The same PowerShell window
Done Windows PowerShell Copy
`$p = (Invoke-MgGraphRequest -Method GET -Uri ($g + '/sites/' + $siteId + '/permissions')).value
foreach ($x in $p) {
Invoke-MgGraphRequest -Method GET -Uri ($g + '/sites/' + $siteId + '/permissions/' + $x.id) | ConvertTo-Json -Depth 8
}`

Windows PowerShell Copy
`Disconnect-MgGraph`

Check One entry, for your app, with write. The second block signs the admin out of Graph.

- Done step 8.3

#### 8.3Prove it with the app's own key

Tenant admin Windows PowerShell
Done The first block asks for the client secret and hides it as you paste. Run it by itself, then the second.
Windows PowerShell Copy
`$g = 'https://graph.microsoft.com/v1.0'
$siteId = ' PASTE-SITE-ID '
$secret = Read-Host 'Paste the client secret, it stays hidden' -AsSecureString`

Windows PowerShell Copy
`$plain = [System.Net.NetworkCredential]::new('', $secret).Password
$tok = Invoke-RestMethod -Method Post -Uri 'https://login.microsoftonline.com/ PASTE-TENANT-ID /oauth2/v2.0/token' -Body @{
client_id = ' PASTE-CLIENT-ID '; scope = 'https://graph.microsoft.com/.default'; client_secret = $plain; grant_type = 'client_credentials' }
$h = @{ Authorization = 'Bearer ' + $tok.access_token }
$plain = $null
'The app has its key.'`

Windows PowerShell Copy
`(Invoke-RestMethod -Headers $h -Uri ($g + '/sites/' + $siteId + '/drives')).value | Select-Object -Property 'name','id'
try { Invoke-RestMethod -Headers $h -Uri ($g + '/sites/root') | Out-Null; 'FAIL the app can read another site' } catch { 'PASS other sites are closed (' + [int]$_.Exception.Response.StatusCode + ')' }
try {
$f = Invoke-RestMethod -Method Put -Headers $h -Uri ($g + '/drives/ PASTE-INBOX-ID /items/root:/zz-proof.txt:/content') -Body 'proof' -ContentType 'text/plain'
Invoke-RestMethod -Method Delete -Headers $h -Uri ($g + '/drives/ PASTE-INBOX-ID /items/' + $f.id) | Out-Null
'PASS the app can add and remove a file in Inbox'
} catch { 'FAIL ' + $_.Exception.Message }`

Check Three results: the rooms listed with their IDs, PASS with 403 for other sites, and PASS for the file in Inbox.
Leave this window open for step 10.5. The key lasts about an hour; after that, run the first two blocks again.
Microsoft: get access without a user

No steps to show here with the current filter.

9

### Part 9: Mailboxes

The app may read the mailboxes the Chairman has listed, and no others. Exchange enforces the list, so a mistake in the web app cannot widen it.
0 of 5 done

- Done step 9.1

#### 9.1Write the list and have it signed

IT This page, then paper
Done Mailboxes to connect One address on each line: the Chairman's first, then each office member's.
Why The plan keeps the Chairman's signed list of connected mailboxes. The commands below use exactly these addresses.
Check The list is here, and a signed copy is on file.

- Done step 9.2

#### 9.2Mark the mailboxes and give the app its mail role

Tenant admin Windows PowerShell
Done Windows PowerShell Copy
`Connect-ExchangeOnline -UserPrincipalName ' admin@yourtenant.onmicrosoft.com '`

Windows PowerShell Copy
`$sp = ' PASTE-ENTERPRISE-APP-OBJECT-ID '
foreach ($m in @( 'chairman@yourdomain.in','pa@yourdomain.in' )) { Set-Mailbox -Identity $m -CustomAttribute1 ' ChairmanOffice ' }
New-ServicePrincipal -AppId ' PASTE-CLIENT-ID ' -ObjectId $sp -DisplayName ' Chairman Office Vault '
New-ManagementScope -Name ' ChairmanOffice mailboxes' -RecipientRestrictionFilter "CustomAttribute1 -eq ' ChairmanOffice '"
New-ManagementRoleAssignment -App $sp -Role 'Application Mail.Read' -CustomResourceScope ' ChairmanOffice mailboxes'`

Why The tag marks the mailboxes, the scope gathers every mailbox that carries the tag, and the role lets the app read mail inside that scope only.
If CustomAttribute1 already carries something else in your tenant, use another number from 1 to 15 in every line.
Check Each command returns without a red error.
Microsoft: RBAC for Applications in Exchange Online , Exchange Online PowerShell

- Done step 9.3

#### 9.3Test the scope

Tenant admin The same PowerShell window
Done Windows PowerShell Copy
`Test-ServicePrincipalAuthorization -Identity $sp -Resource ' chairman@yourdomain.in ' | Format-Table -AutoSize
Test-ServicePrincipalAuthorization -Identity $sp -Resource ' admin@yourtenant.onmicrosoft.com ' | Format-Table -AutoSize`

Check InScope reads True for the listed mailbox and False for the other. For the second line, any mailbox outside the list will do.
Microsoft: RBAC for Applications in Exchange Online

- Done step 9.4

#### 9.4Confirm that Entra grants no mail permission

Tenant admin The app registration, API permissions
Done Look down the list of permissions. No line starts with Mail. If one does, remove it and withdraw its consent.
Why A Mail.Read grant in Entra covers every mailbox in the organisation, whatever the scope in Exchange says.
Check API permissions shows no Mail line.
Microsoft: RBAC for Applications in Exchange Online

- Done step 9.5

#### 9.5Read one message with the app's key

Tenant admin The PowerShell window from step 8.3
Done Exchange can take from 30 minutes to 2 hours to apply a new role, so run this after a break. If the window from step 8.3 was closed, run its first two blocks again.
Windows PowerShell Copy
`try { Invoke-RestMethod -Headers $h -Uri ($g + '/users/ chairman@yourdomain.in /mailFolders/inbox/messages' + '?$top=1&$select=subject,receivedDateTime') | Out-Null; 'PASS a listed mailbox can be read' } catch { 'FAIL ' + $_.Exception.Message }
try { Invoke-RestMethod -Headers $h -Uri ($g + '/users/ admin@yourtenant.onmicrosoft.com /mailFolders/inbox/messages' + '?$top=1') | Out-Null; 'FAIL a mailbox outside the list can be read' } catch { 'PASS other mailboxes are closed (' + [int]$_.Exception.Response.StatusCode + ')' }`

Check PASS twice.

No steps to show here with the current filter.
This part is switched off in Names and IDs. Mailboxes that live outside Microsoft 365 are connected read-only from the web app's side, during web development.

10

### Part 10: Proof before code

A handful of tests. Each one settles something the web app will lean on. Web development starts when all of them pass.
0 of 6 done

- Done step 10.1

#### 10.1Two PCs, one document

IT Two office PCs
Done
- On both PCs, open the same Word file from Working with Open in app .
- Type on both. Each PC sees the other's words arrive.
Check Both people's text is in the file, and neither PC said the file was locked.
Microsoft: what blocks editing together

- Done step 10.2

#### 10.2Two PCs, two names

IT The same two PCs
Done
- With Track Changes on, type on both PCs.
- Point at each change. It carries the name set on that PC in step 6.4.
- If you want tracking locked, try it now on a test copy: Review , Tracking , Track Changes , Lock Tracking . Repeat step 10.1 on that copy, and lock the templates only if both tests still pass.
Why Both PCs are signed in to one account, so this test is what shows that Word keeps the two people apart. I could not try it for you.
Check Two names on two changes.
Microsoft: Track changes in Word , Word options, General

- Done step 10.3

#### 10.3History comes back

IT The Working library on the site
Done
- Select the test file, then Version history .
- Restore an older version. Then restore the newest one.
Check Both restores work, and the list still shows every version.
Microsoft: versioning settings

- Done step 10.4

#### 10.4A deleted file comes back

IT An office PC, then the site
Done
- Delete a test file in Working from an office PC.
- On the site open Recycle bin , select the file, then Restore .
Check The file is back where it was. Deleted files wait in the recycle bin for 93 days.
Microsoft: how deletion works in SharePoint

- Done step 10.5

#### 10.5The app's key can do the building blocks

Tenant admin The PowerShell window from step 8.3
Done Windows PowerShell Copy
`$inbox = ' PASTE-INBOX-ID '
$working = ' PASTE-WORKING-ID '
function Step($name, [scriptblock]$call) {
try { $r = & $call; Write-Host ('PASS ' + $name); return $r } catch { Write-Host ('FAIL ' + $name + ' ' + $_.Exception.Message); return $null }
}
$up = $g + '/drives/' + $inbox + '/items/root:/zz-proof.txt:/content'
$f = Step 'Upload a file to Inbox' { Invoke-RestMethod -Method Put -Headers $h -Uri $up -Body 'proof one' -ContentType 'text/plain' }
Start-Sleep -Seconds 2
$f = Step 'Save a second version' { Invoke-RestMethod -Method Put -Headers $h -Uri $up -Body 'proof two' -ContentType 'text/plain' }
$item = $g + '/drives/' + $inbox + '/items/' + $f.id
$v = Step 'Read its versions' { (Invoke-RestMethod -Headers $h -Uri ($item + '/versions')).value }
Write-Host (' versions on the file: ' + @($v | Where-Object { $_ }).Count)
$list = Step 'Find the Inbox list' { Invoke-RestMethod -Headers $h -Uri ($g + '/drives/' + $inbox + '/list' + '?$select=id') }
$li = Step 'Find the list item' { Invoke-RestMethod -Headers $h -Uri ($item + '/listItem' + '?$select=id') }
Step 'Write a tag' { Invoke-RestMethod -Method Patch -Headers $h -Uri ($g + '/sites/' + $siteId + '/lists/' + $list.id + '/items/' + $li.id + '/fields') -Body '{"coStatus":"Proof"}' -ContentType 'application/json' } | Out-Null
$wroot = Step 'Find the Working room' { Invoke-RestMethod -Headers $h -Uri ($g + '/drives/' + $working + '/root' + '?$select=id') }
$copy = @{ parentReference = @{ driveId = $working; id = $wroot.id }; name = 'zz-proof-copy.txt'; includeAllVersionHistory = $true } | ConvertTo-Json -Depth 4
Step 'Ask for a copy into Working, with its history' { Invoke-RestMethod -Method Post -Headers $h -Uri ($item + '/copy') -Body $copy -ContentType 'application/json' } | Out-Null
$c = $null
foreach ($i in 1..10) { try { $c = Invoke-RestMethod -Headers $h -Uri ($g + '/drives/' + $working + '/root:/zz-proof-copy.txt'); break } catch { Start-Sleep -Seconds 3 } }
if ($c) { Write-Host 'PASS The copy arrived in Working' } else { Write-Host 'FAIL The copy did not arrive in Working within 30 seconds' }
if ($c) { $cv = Step 'Read the versions of the copy' { (Invoke-RestMethod -Headers $h -Uri ($g + '/drives/' + $working + '/items/' + $c.id + '/versions')).value }; Write-Host (' versions on the copy: ' + @($cv | Where-Object { $_ }).Count) }
Step 'Change tracking on Working' { Invoke-RestMethod -Headers $h -Uri ($g + '/drives/' + $working + '/root/delta') } | Out-Null
$old = @($v) | Sort-Object { [datetime]$_.lastModifiedDateTime } | Select-Object -First 1
Step 'Restore the first version' { Invoke-RestMethod -Method Post -Headers $h -Uri ($item + '/versions/' + $old.id + '/restoreVersion') } | Out-Null
try {
$mv = Invoke-RestMethod -Method Patch -Headers $h -Uri $item -Body (@{ parentReference = @{ driveId = $working; id = $wroot.id }; name = 'zz-proof-moved.txt' } | ConvertTo-Json -Depth 4) -ContentType 'application/json'
Write-Host ('NOTE A direct move across rooms worked here. Same ID after the move: ' + ($mv.id -eq $f.id))
} catch { Write-Host 'NOTE A direct move across rooms was refused, as Microsoft documents. The app files by copy.' }
foreach ($t in @(@($inbox, 'zz-proof.txt'), @($working, 'zz-proof-copy.txt'), @($working, 'zz-proof-moved.txt'))) {
try { $x = Invoke-RestMethod -Headers $h -Uri ($g + '/drives/' + $t[0] + '/root:/' + $t[1]); Invoke-RestMethod -Method Delete -Headers $h -Uri ($g + '/drives/' + $t[0] + '/items/' + $x.id) | Out-Null } catch { }
}
Write-Host 'Test files removed.'`

| Line | What it settles for the web app |

| Upload, second version, read versions | Files go into the vault and keep their history |

| Write a tag | Business, Matter and the other tags can live in the columns |

| Copy into Working with its history | Filing from the Inbox and stamping into Records can cross rooms. The count shows whether history travels with the copy |

| Change tracking | The app can notice edits made in Word without being told |

| Restore the first version | A bad save can be undone |

| NOTE, direct move | Microsoft documents that a move cannot cross libraries. If it works here anyway, the builder may use it; the app must not depend on it |

What the NOTE line said Not run yet A direct move was refused A direct move worked
I have not run this script against a real tenant. If any line says FAIL, send me the whole output before changing anything.
Check Every line says PASS, the copy shows two versions or more, and the NOTE is recorded above.
Microsoft: copy a file , move a file , track changes with delta

- Done step 10.6

#### 10.6The mail scope holds

IT Your notes from Part 9
Done Steps 9.3 and 9.5 both passed, and step 9.4 found no Mail line.
Check All three are ticked in Part 9.

No steps to show here with the current filter.

11

### Part 11: The handover sheet

Everything web development needs from Microsoft, on one sheet. It fills itself from what you typed above.
0 of 1 done

- Done step 11.1

#### 11.1Hand it over

IT The sheet below
Done
- Read the sheet. Go back and fill any line that says not filled.
- Select Copy the sheet and paste it into the chat where we build the web app.
- The client secret is not on the sheet and never goes into a chat. The builder reads it from the server's secret store.
Check No line on the sheet says not filled.

No steps to show here with the current filter.
Microsoft handover sheet Copy the sheet
The sheet fills itself from the boxes on this page.

#### What web development does with it

- The server gets the tenant ID, the client ID and the secret in its secret store. None of them reaches a browser.
- The first screens are the app's own sign-in and its settings page, where the shared account signs in once to connect its OneDrive.
- Week 2 of the plan's rollout begins: New Business, New Matter, filing from the Inbox, and Open in Word.

Ready for code

### Microsoft is ready for the web app

When every step above carries its stamp, paste the handover sheet into our chat and web development begins.

### What can go wrong

Each line is something you may see on the day, why it happens, and what to do about it.
All Account and roles Site and rooms At the PCs The app Mail Later
39 cases shown

| What you see | Why | What to do | Where |

| Word shows a home plan, or the account's email is at outlook.com or gmail.com | It is a personal Microsoft account, with no SharePoint and no admin center | Stop and read the red box under Part 1 | Account and roles |

| SharePoint is missing under Admin centers | The subscription has no SharePoint, or you are not signed in as an admin | Check the plan under Billing, and sign in with the admin account | Account and roles |

| Create is greyed out in Active sites | The signed-in account is not a SharePoint Administrator | Have the Global Administrator do Part 2, or give you the role | Account and roles |

| The shared account turns out to be the only admin | Common where one person set everything up | Create a separate admin account, move the role to it, then go on (step 1.3) | Account and roles |

| The shared account asks for a sign-in code and the phone is with one person | The second sign-in step is tied to one phone | Register a second method that IT holds, and keep one phone in the office | Account and roles |

| The script says NOT MADE for a room | A library of that name exists already, or the sign-in lacks Sites.Manage.All | If the room exists, carry on. If not, run the Connect-MgGraph line from step 3.1 again | Site and rooms |

| The script says SKIPPED for a tag | That label is already taken in that library | Add the column by hand with a slightly different label, and note it on the handover sheet | Site and rooms |

| A room was created with the wrong name | A slip while typing | Rename it in Library settings. Its ID stays the same, and the app goes by the ID | Site and rooms |

| Staff can create or delete libraries | The shared account was added as a site member or owner | Move it to Site visitors (step 2.3) | Site and rooms |

| Staff can change a file in Records | Records has its own permissions, or the account is a site member | On Records' permissions page select Delete unique permissions, then check step 2.3 | Site and rooms |

| The site has a Documents library nobody asked for | Every team site comes with one | Leave it empty. Staff can only read it, and the app ignores it | Site and rooms |

| A file or a folder was deleted by mistake | Contribute lets staff delete in Inbox and Working | Restore it from the site's Recycle bin within 93 days. For many files at once, use Settings, Restore this library, up to 30 days back | Site and rooms |

| Old versions of a draft are gone | The library is on automatic limits, or the fixed count was reached | Set Working to a fixed count (step 3.4). Finals are safe, because each is a stamped copy | Site and rooms |

| A final is needed before the web app exists | Staff cannot put anything into Records, by design | The admin account uploads the signed PDF into Records, and the app takes over at go-live | Site and rooms |

| The Inbox folder shows a lock, and saved files do not upload | The library asks for check-out, or has a required column | In Inbox's Versioning settings set check-out to No, and make sure no column is required | At the PCs |

| Sync says the folder cannot be synced because of a shortcut | Sync and Add shortcut to My files were both used for the Inbox | Remove the shortcut from OneDrive, then use Sync only | At the PCs |

| AutoSave is greyed out | The file sits outside OneDrive and SharePoint, or is an old .doc or .xls file, or Office is not the subscription version | Save it into the Inbox folder as .docx or .xlsx, and check File, Account | At the PCs |

| Every tracked change carries the same name | Always use these values regardless of sign in to Office is not ticked for that Windows user | Do step 6.4 on that PC, inside each Windows sign-in | At the PCs |

| Two people share one PC and one Windows sign-in | Word keeps one name for each Windows user | Give each person a Windows sign-in of their own | At the PCs |

| Saved files land in OneDrive and not in the Inbox | The default save location was not set in that program | Do step 6.3 in Word and again in Excel. Nothing is lost: once connected, the app lists OneDrive files under Needs filing | At the PCs |

| Files from other PCs appear on this PC's Desktop | OneDrive folder backup is on, and every PC shares one OneDrive | Turn Desktop, Documents and Pictures off under Manage backup on every PC (step 6.1) | At the PCs |

| Word says the file is locked when a second person opens it | It was marked as final, protected with a password, checked out, or is an old .doc file | Remove the mark or the password, and save as .docx | At the PCs |

| The shared password was changed because someone left | Every PC, and the app's OneDrive connection, used the old one | Sign in again on each PC. If the app asks, connect the office OneDrive again on its settings page | At the PCs |

| Grant admin consent is greyed out | Your role cannot consent to Microsoft Graph application permissions | A Privileged Role Administrator or Global Administrator selects it | The app |

| The grant in step 8.1 is refused | The PowerShell sign-in lacks Sites.FullControl.All, or that admin has no rights on the site | Run Connect-MgGraph again, as the admin who created the site | The app |

| The app's key is refused on the vault | The grant is missing, an ID was mistyped, or consent was not given | Run step 8.2, compare the IDs with the handover sheet, and check step 7.2 | The app |

| The app's key can read another site | A broad permission such as Sites.Read.All was added | Remove it under API permissions. Sites.Selected is the only application permission | The app |

| The token request says the client secret is not valid | The Secret ID was copied in place of the Value, or the secret has expired | Create a new secret (step 7.4) and store its Value | The app |

| The secret expired and the app stopped | Every secret ends on its date | Create a new one, update the server, delete the old one. The reminders from step 7.4 prevent this | The app |

| Connecting the office OneDrive says admin approval is needed, or that the account is not assigned | Consent was not granted, or the shared account was not added under Users and groups | Check steps 7.2 and 7.5 | The app |

| The app loses the OneDrive connection now and then | Microsoft can end a kept sign-in at any time. An admin can revoke it, and it lapses after 90 days without use | The shared account signs in once more on the app's settings page | The app |

| Exchange answers that Enable-OrganizationCustomization must be run first | Some tenants need that one-time switch before scopes and role assignments can be created | Run Enable-OrganizationCustomization once, wait a few minutes, then repeat step 9.2 | Mail |

| The test shows InScope False for a mailbox on the list | The mailbox does not carry the tag yet, or Exchange has not caught up | Check the tag with Get-Mailbox, wait up to two hours, and test again | Mail |

| The app can read a mailbox that is not on the list | Mail.Read was also granted in Entra, which covers every mailbox | Remove it under API permissions (step 9.4) | Mail |

| Someone on the list leaves | Their mailbox stays connected until its tag is cleared | Decide with the Chairman. To disconnect it, set CustomAttribute1 to $null on that mailbox | Mail |

| The mailboxes are with Google or another host | The mail role here covers Exchange Online only | Switch Part 9 off in Names and IDs. Mail is connected from the web app's side | Mail |

| The admin who did this setup leaves | Only one person knew the pieces | Keep two admins from the start, and keep the handover sheet with IT and with the Chairman's office | Later |

| Someone asks for the client secret by message | It is the quickest thing to ask for | Never send it. The builder reads it from the server's secret store | Later |

| Storage runs short | Scans and versions add up, and the pool is 1 TB plus 10 GB a licence | See each site's size under Active sites. Lower the version count in Legacy first, then buy storage | Later |

#### What protects the files before the app exists

- Every room keeps a version history, so an earlier state of a file can be brought back.
- A deleted file waits in the site's recycle bin for 93 days.
- A whole room can be wound back to any moment in the last 30 days with Restore this library, by a site owner.

### What I could not check for you

- Nothing on this page was run in your tenant. The click paths and commands were read against Microsoft's own pages on 3 December 2026, and the commands passed a syntax check.
- Microsoft renames screens and buttons often. A label here may read slightly differently on your screen.
- Whether Word shows two names for two PCs on one account. Step 10.2 settles it.
- Whether the write role covers every call the web app needs, and whether a copy carries its history across rooms. Step 10.5 settles both.
- Whether your tenant already uses CustomAttribute1, or forces a fresh sign-in on a schedule. The admin will know.

### Sources

- Work, school and personal accounts
- What version of Office am I using?
- SharePoint Administrator role
- SharePoint limits
- Microsoft 365 apps licensing guidance
- Create a site
- Change the sharing settings for a site
- Site membership in the admin center
- Understanding permission levels
- Customize permissions for a list or library
- Create a document library
- Enable and configure versioning
- Plan version storage
- Version limits on a library
- Restore a shared library
- SharePoint data deletion
- Sync SharePoint files with your computer
- Sync and Add shortcut cannot both be used
- Back up your folders with OneDrive
- Customize the save experience in Office
- Word options, General
- Track changes in Word
- What is AutoSave?
- Troubleshoot co-authoring Word documents
- Register an application
- Grant tenant-wide admin consent
- Restrict an app to a set of users
- Refresh tokens
- Overview of Selected permissions
- Get a site by path
- Create a list
- Create a column in a list
- columnDefinition
- Get access without a user
- Microsoft Graph PowerShell sign-in
- driveItem: delta
- driveItem: copy
- driveItem: move
- RBAC for Applications in Exchange Online
- Connect to Exchange Online PowerShell
This setup belongs to the Chairman's Office Interactive Plan .
