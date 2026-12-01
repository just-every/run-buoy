# Kettle & Crumb

Kettle & Crumb is a fictional independent Auckland bakery supplying 40 cafés
with sourdough, rolls and morning pastries. Its wholesale coordinator tracks
one account per café and renews written supply agreements. Drivers use four
delivery routes, and staff review delivery and order issues each week.

## Start the example

Use a separate checkout of this branch so your existing Buoy user and records
stay in their own installation. From that checkout, after installing the RER
CLI as described in the [README](../../README.md), run:

```sh
cp examples/kettle-and-crumb/branding.json src/branding.json
cp examples/kettle-and-crumb/customization.json src/buoy/customization.json
rer dev
```

Open the private `RER_OPEN` link on the machine running Buoy and complete
**Finish setup**. The lobby and sign-in show the bakery name and terracotta
accent. The signed-in footer describes the wholesale workspace.

## Configure wholesale accounts

1. Open **Fields → Create a field**. Create the **Picklist** in
   [delivery-route.json](delivery-route.json), with the exact key
   `delivery_route` and one option per line. The file is also the request body
   for `POST /api/buoy/fields` in an authenticated owner or admin session.
2. Open **Accounts → Evidence freshness**. Keep billing at **30** days and
   set support to **7** days. The wholesale coordinator checks delivery
   issues weekly, so an older support snapshot should be marked stale before
   it is used in a renewal review. [evidence-freshness.json](evidence-freshness.json)
   is the request body for authenticated `PUT /api/buoy/settings/staleness`.
3. Open **Accounts → Create account**. Create **Fernlight Café**, with renewal
   date **31 March 2027**, **30** days' notice and evidence reference
   `Wholesale supply agreement KC-017, clause 8`. Choose **North Shore** as the
   delivery route. Return to **Accounts** to see the route under the café name.
4. Open **Search** and enter `North Shore`. The result links to Fernlight Café.
   To correct its route later, open **Fields**, edit the café's manual values,
   and cite the dispatch record that confirms the change.

## Export the category

For a weekly route count, open **Reports → Build a report**, name it **Cafés
by delivery route**, set **Group by** to `custom.delivery_route`, **Measure** to
**Account count** and **Aggregation** to **count**. Change **Filter rules JSON**
to `{"match":"all","conditions":[]}`, save the report, then export its CSV.
The CSV includes a North Shore row with one account. For per-café values,
definitions and history, export the installation archive:

```sh
rer dev --stop
rer export --output exports/kettle-and-crumb.rer
```

The archive also carries the evidence-freshness setting. Apply the two source
configuration files in another checkout if restoring there so it uses the
same branding and runway layout. See [Backups](../../docs/backups.md).
