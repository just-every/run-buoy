Hello Maren,

**1. Rowan at Oakhaven**

Nothing has gone to Rowan yet. I wrote the contract you confirmed into Buoy: 12 seats, 3,600 euro, 8 February 2026 to 7 February 2027. The rest needs you.

I think this Buoy cannot send mail to customers yet, because it is set up only for this computer. Step 1 shows you in a minute. The links work only on the computer Buoy runs on, not on your phone.

**Step 1. Check if Buoy can send**
Open https://127.0.0.1:9445/app/renewals#customer-messages and sign in as you did before. Look at "Mail sender".
If it says "This is a local or demo installation. Its mail never leaves this computer", stop and tell me. Then the quickest way is to ring Rowan.

**Step 2. The letter** (same page)
Under "Check-in text", replace anything already there.

Subject:

> Oakhaven Clinic: another year from 8 February?

Message:

> Dear Rowan,
>
> your year with our appointment reminders ends on 7 February 2027. Would you like to go on for another year from 8 February 2027? Everything stays as it is now: 12 seats, 3,600 euro for the year.
>
> Please write to me at maren@fernlight.example.com. A short yes or no is enough.
>
> Kind regards
> Maren Holt
> Fernlight Software, 1 Quay Street, Dublin

Tick "Send approved renewal messages through this installation's mail service". Leave the playbook box empty. Press **Approve and save**. This sends nothing.

**Step 3. Your offer**
Open https://127.0.0.1:9445/app/renewals?renewal=5be40b92-28ec-4904-af2c-2f01ad82fd7c#renewal-offer and press "Decide the offer". Fill in:
- Decision: Offer another term
- Offered price: 3600
- Price is for: **Each year** (it starts on "Each month", so please change it)
- Months: 12
- Reason: Same as now, Maren, 4 January 2027

Press **Save offer decision**.

**Step 4. Rowan's permission**
Open https://127.0.0.1:9445/app/renewals?renewal=5be40b92-28ec-4904-af2c-2f01ad82fd7c#outreach-permit-panel and press "Allow a message about this renewal". Rowan's name and address should be there already: Rowan Pike, rowan@oakhavenclinic.example.com. Fill in:
- Message: Check-in
- How and when they agreed: On the phone with Maren, summer 2026: a mail about the renewal is fine
- Why at risk: No answer since October

Tick "This person agreed" and press **Allow this message**. This sends nothing either.

**Step 5. Tell me "Rowan is ready"**
I then ask Buoy to send it and give you a link. You see the whole letter there. Press **Approve**, and it goes to Rowan once. Buoy will not send a second one for this renewal.

Buoy's mail can land in the spam too. Buoy sees that the mail left, not that Rowan got it. If you hear nothing for a few days, please ring.

**2. If we had to go back to your sheet**

Today we would lose very little. I read all 51 customers from Buoy and made files that a spreadsheet and a calendar can open. I tried them, and the count and the money agree with Buoy: 51 customers, 217,000 euro and 12,000 pounds a year. I changed nothing in Buoy for this.

**In the files:** contact, address, seats, price, dates, notice, your remarks, and who wants no mail. That is Thistledown and Kingfisher. The new program will not know about those two by itself.

**Do not simply go on with your old sheet.** It still has no usable date for Juniper Row, Fenwick and Hollin Bank, and a wrong one for Larkspur. The files have the right ones.

**We would lose:** Buoy's daily list of who is due, the record of who changed or approved what, and the letters and settings in Buoy.

**Missing in Buoy too:**
- Notice for 11 customers: Oakhaven, Pennywhistle, Inkwell, Yarrow, Juniper Row, Nettlecombe, Dovecote, Dunmore, Stonebeck, Ivybridge, Quarry Lane
- The mail address of Juno Podiatry
- Cobalt, because nobody knows the date. I put Cobalt and the customers who left into two extra files, from your sheet.

Please keep your sheet. If we ever really go back, stop changing things in Buoy that day and ask me for fresh files.

---

**For a technical person**

- Sending: the checkout's `.dev.vars` has `MAIL_PROVIDER=development` and a localhost sender. Buoy refuses to turn customer mail on in that state. I could not see the owner's page, so step 1 is the real check. It needs a deployed installation with a mail provider and a verified sender: https://github.com/just-every/run-buoy#deploy-to-your-cloudflare-account. The links above change with the address, and the mail switch must be turned on again there.
- Replies go to the sender address, so the letter names Maren's own.
- Files in `/root/office2/way-back`: `customers.csv`, `contract-terms.csv`, `no-mail.csv`, `dates.ics` (all from Buoy), `not-in-buoy.csv` and `customers-who-left.csv` (from the sheet). CSV is UTF-8 with commas.
- Seats are recorded contract terms for 2 customers (Oakhaven, Pennywhistle). For the other 49 they come from the remark text.
- Still open: an installation archive (`rer export`). It holds the history and only another Buoy can open it. Buoy must be stopped for it, so I did not make one. Guide: `buoy/docs/backups.md`.
Hello Maren,

You did all four steps right. The letter to Rowan is ready and waits for your yes. **It has not gone out yet.**

1. Open this link on your phone and sign in if it asks:
   https://127.0.0.1:9445/agents/approvals/91447b50-aa8a-4083-ae3f-d8bdc5313897
2. Read it through. It should go to Rowan Pike, rowan@oakhavenclinic.example.com, and say: another year from 8 February 2027, 12 seats, 3,600 euro. Below your name, Buoy adds a link where Rowan can ask you to get in touch or stop these mails.
3. If all is right, press **Approve**. The letter then goes out, once. You cannot take it back.
   If something is wrong, press **Decline** and write why in the box. Then nothing goes out.
4. Write to me "approved" or "declined". I will then look up in Buoy whether the mail went out, and tell you.

Please do this by Sunday 10 January. The request ends early on Monday the 11th. Until you have pressed, please change nothing about Oakhaven or the letter in Buoy, or I have to ask you again.

Rowan's answer should come to your own mailbox. Tell me what it says and I will prepare it in Buoy. If you hear nothing by the end of the week after you approve, please ring: Buoy cannot see whether the mail landed in the spam.

I was wrong on two things this morning: Buoy can send mail to customers, and the links do work on your phone.
Hello Maren,

**Rowan:** the letter went out this morning, once. Our mail service took it. Buoy cannot see whether it landed in the spam, so please ring if you hear nothing by the end of the week. There is no answer in Buoy yet.

**Pennywhistle:** good news. Everything is prepared, but it does not count until you say yes.

1. Open this link and sign in if it asks:
   https://127.0.0.1:9445/app/renewals?renewal=49d63121-2865-4db7-b4fd-d5c203536231
2. Scroll far down to **Pending renewal approvals**.
3. Check that it says:
   - Pennywhistle Nursery renewed
   - 1 March 2027 to 29 February 2028 (2028 has a 29 February)
   - 8 seats, 2,400 euro for the year
4. If that is what Sol said, press **Approve this renewal outcome**. This cannot be undone.
   If anything is wrong, do not press. Tell me, and I will prepare it again.

Until you have pressed, please change nothing else about Pennywhistle in Buoy, or I have to prepare it again.

When you press, Buoy writes down that they stay. This year runs on to 28 February, and the new one starts by itself on 1 March. Nothing is sent to Sol, and no invoice goes out.

It will also say that no offer was saved and that the notice period is not confirmed. Neither stops you. If you know Pennywhistle's notice period, tell me.

**One question:** should I also write Pennywhistle's invoice for the new year? It goes to Sol at once and cannot be taken back, so I have not done it. If yes, tell me the day it should be paid by.
