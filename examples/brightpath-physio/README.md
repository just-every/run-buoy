# Brightpath Physio

Brightpath is an invented group of 30 physiotherapists across four Leeds
clinics. This installation tracks employer service agreements and community
referral partnerships. Keep patient records, appointment details and clinical
notes in the clinic's clinical system. The [sample configuration](clinic-configuration.json)
lists four invented organisations to enter by hand. It contains no patient information.

## Install the example

Use a separate checkout containing this example. From that checkout's root:

```sh
git apply --check examples/brightpath-physio/installation.patch
git apply examples/brightpath-physio/installation.patch
node scripts/edition-authoring/cli.mjs lock
rer dev
```

If rer is missing, follow [Run locally](../../README.md#run-locally). Commit the
applied changes in your business repository. Open the private owner link,
confirm the owner on **Finish setup**, and open **Accounts**. The Lobby,
sign-in and signed-in header should show **Brightpath Physio**, and the
primary controls use a teal accent. The create form asks for an employer or
referral partner and a signed service agreement reference.

The patch sets the setup defaults in `rer-setup.json` and the current name
and colour in `src/branding.json`. It updates the project descriptor’s setup
checksum. The installer writes those branding values on first setup. The patch also adjusts Lobby and account form copy.
Package, database and edition identifiers remain compatible with seed
migrations and archive policy.

## Record and use the lead clinic

1. Open **Fields → Create a field**. Use key `lead_clinic`, label **Lead clinic**,
   type **Picklist**, and the four options in the sample configuration.
2. In **Accounts → Create account**, enter the confirmed terms for a sample
   partnership. Open `/app/fields`, choose that partnership and save
   `{"lead_clinic":"Headingley"}` with the agreement reference. Repeat for the
   other three partnerships, using their matching clinics. Create and field
   save are two native operations. After a field validation error, correct
   the value on the existing account. Preserve any other stored manual values
   in the same JSON object when editing an existing account.
3. Open `/app/workspace` and expand **Filter, sort and save a view**. Name the
   account view **Clinic partnerships**, keep filter rules
   `{"match":"all","conditions":[]}`, use columns `name`, `custom.lead_clinic`
   and `renewalDate` on separate lines, and sort by `name`. Select **Share this view definition with staff** if the fresh owner should
   be able to open the view after a restore. Preview or save the view. Confirm the four clinics appear next to their partnerships.
4. In **Search**, enter **Headingley**. The owner should find **Northbank
   Cycle Works** by its current field value.
5. In **Reports → Build a report**, name the report **Partnerships by clinic**.
   Group by `custom.lead_clinic`, choose **Account count** and **Count**, clear
   the default filter to `{"match":"all","conditions":[]}`, and save.
   Download its CSV and check for one partnership in each clinic. The CSV is
   a clinic summary. The installation archive retains each account's exact
   field value and history.

## Set the clinic workflow

On **Accounts**, expand **Task reminders and cover** and save a reminder
three days before the due date, escalation two days overdue and the
`Europe/London` time zone. This gives the clinic administrators notice
before the next weekly handover without treating a one-day delay as an
escalation. The setting applies to existing and future open tasks.
It uses Buoy's native reminder scheduler and changes no approval authority.

## Rehearse a narrower user's first sign-in

Create a dynamic segment named **Headingley partnerships** with this rule:

```json
{"match":"all","conditions":[{"field":"custom.lead_clinic","op":"eq","value":"Headingley"}]}
```

Create a custom **Headingley coordinator** profile whose only allowed
permission is **Read accounts** set to `scope`. Set segment scope to
**Headingley partnerships** and commercial visibility to **none**. Invite
**Casey Reed** as a native member using `casey@brightpath.example`. Assign
the profile, the same segment scope and **none** for visibility before Casey
accepts. Use the [staff guide](../../docs/roles.md#add-a-narrower-staff-member)
for the native invite and local sign-in commands.

Casey should see Northbank in **Accounts** and find it by name in **Search**.
Oakfield should be absent from the list and search, and its direct account
URL should return 404. The custom field and commercial evidence are outside
Casey's projection. Saving accounts, approving renewals, opening the field
editor and exporting the owner report should be refused. Casey's approval
queue should be empty.

## Back up, restore and upgrade

Keep the archive, the applied Brightpath source commit and the private staff
recovery record described in [Backup and restore](../../docs/backups.md).
In a fresh restore, check the four partnerships, their lead-clinic values,
the 3-day and 2-day workflow settings, and the Headingley profile definition.
Recreate the invitation and assignment for Casey, then repeat the sign-in
checks. Use [Track and upgrade a Buoy adaptation](../../UPGRADING.md)
to review an incoming seed release against the applied patch.

### Original v0.1.4 to v0.1.5 rehearsal

The original Brightpath patch and generated source inventory merged cleanly into
`v0.1.5`. The incoming release changed mail configuration and the archive
policy and added `0081_agent_door_relay.sql`. Running `rer setup` on the
upgraded checkout applied that one migration. The clinic values, reminder
timing, saved list, search, clinic CSV and recorded renewal decision were
readable after the upgrade.

The v0.1.4 archive also imported directly into a fresh checkout of the newer
source, before owner setup. The archive receipt counted 199 tables and 52
rows. The fresh owner saw the same four clinic values and workflow settings,
and could use the shared list and clinic CSV. The custom profile definition
was available for a new staff assignment.

On the restored installation, Casey signed in through the local picker and
saw only Northbank Cycle Works. Oakfield's account URL returned 404.
Direct account writes, a renewal approval attempt, the field editor and the
owner report export were refused.

A re-export matched the original rows in ten sampled business tables,
including account and field history, settings, decisions, shared workspace
views, reports, segments and role definitions. Its inventory recorded the
new migration, and staff assignments and sessions remained excluded.
