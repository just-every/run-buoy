# Saltmarsh Outdoor Co.

Saltmarsh is a fictional online outdoor-gear retailer with a six-person
warehouse in Biddeford, Maine. It sells directly to consumers and has seasonal
supply agreements with guide services and independent outfitters. This example
uses Buoy for those partner agreements. Direct shipments to expedition leaders
need a stock and shipping-capacity review before their contracts renew.

## Prepare a separate checkout

From the root of a disposable checkout of this example's revision:

```sh
git apply --check examples/saltmarsh-outdoor-co/installed-brand.patch
git apply examples/saltmarsh-outdoor-co/installed-brand.patch
cp examples/saltmarsh-outdoor-co/branding.json src/branding.json
rer dev
```

Open the private local sign-in link printed by RER and confirm **Finish setup**.
The Lobby at `/`, sign-in and signed-in pages use the pine-green accent and
Saltmarsh name. The signed-in footer, also used in customer shared plans,
describes the supply agreements and Maine warehouse. The Lobby uses its
normal setup and sign-in status copy. For this seed revision, the example
patch overrides the hard-coded shell name, footer and theme color in the
adapted checkout.

## Record a fulfillment program and prepare warehouse reviews

1. In **Fields → Create a field**, enter the key, label and picklist choices
   from [fulfillment-program.json](fulfillment-program.json).
2. In **Segments → Create a segment**, use **Dynamic rules** and **All
   conditions**. Copy the conditions array, title and two-day offset from
   [warehouse-review.json](warehouse-review.json) into **Rule conditions**,
   **Entry playbook title** and **Playbook due in days**. The segment name is
   `Direct outfitter renewals in 45 days`. Leave tier and stage unset.
3. In **Accounts → Create account**, add **Pine Narrows Guide Service** and
   **Penobscot Trail Supply**. Give each a renewal date 40 days from today,
   a 30-day notice period and a synthetic agreement reference. Leave billing
   and support blank. On each resulting account page follow **Custom field
   values → Edit field values**. For Pine Narrows record
   `{"fulfillment_program":"Direct to outfitter"}`. For Penobscot record
   `{"fulfillment_program":"Retail stockist"}`. Cite the warehouse program
   register as the source. Keep any other manual values already present.
4. In **Segments**, check that only Pine Narrows entered the review segment.
   Its account has one proposal named **Check guide-season stock and shipping
   capacity** and a due date two UTC calendar days after entry. Review and
   choose **Approve and create task**. Confirm one approved task and one
   entry interval. The stockist should have neither.

Both JSON definitions are direct request bodies for authenticated owner/admin
calls to `POST /api/buoy/fields` and `POST /api/buoy/segments`.

## List, search and download

In **Accounts → Your workspace**, open **Filter, sort and save a view**.
Use [warehouse-view.json](warehouse-view.json) for the name, filter, columns
and sort. Enter the two columns one per line and leave sharing unchecked.
Save the view and confirm both partners and their distinct fulfillment programs
appear. Click **Download current view (CSV)**. The file includes both account
IDs and names, the program column and the renewal date. The same view fixture
can be submitted inside a `view` property to authenticated
`POST /api/buoy/workspace/views`.

Under **Search**, search for `Direct to outfitter`. The current account
field should match Pine Narrows. Penobscot should stay out of that result.

## Back up and upgrade the example

Stop dev and run `rer export --output exports/saltmarsh.rer`. Keep the adapted
source commit or the exact seed commit plus the two branding inputs with the
archive. Follow the [backup and upgrade guide](../../docs/backups.md) in a
separate empty checkout. Apply the example branding before setup and create a
fresh owner. Confirm the two accounts, their picklist history, one active
segment entry and the approved task. Recreate the fresh owner's private view
with [warehouse-view.json](warehouse-view.json) and compare its CSV with the
pre-backup download.
