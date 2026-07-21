# The CD-side system — Mann pilot design

**Status:** DESIGN (2026-07-21). Grew out of the NESQUIK data-type audit. Supersedes the
casting-translator plan (`holdcrew/docs/casting-translator.md`) — that doc scoped a booking-sheet
→ TALENT-row translator; this widens to the whole CD→production seam, with the casting app as
the receiver.

---

## What we actually know about Mann Casting (two real corpora)

**2019, pre-digital — the SESSION deliverable** (NESQUIK, `/uploads/casting-upload`):
typed runsheet (identity keyed by **slate number**) + role-foldered video files named by number
+ a director "OK" doc + scanned headsheet PDFs. Paired reads share a tape (`53.A/53.B`), actors
cross roles, REQUEST/MINOR flags ride the runsheet.

**2026, digital — the BOOKING deliverable** (Grammarly samples, June): Mann runs their **own
homemade DB** — actors get emailed a link, self-enter info + photo, and it emits **Actor Info
Sheet** PDFs (contact, union, agent, sizes, availability) + a **Booking Sheet** PDF (deal terms
+ the ✓ cast table).

**The shared failure mode:** in both eras Mann *has* structured data (a runsheet, a DB) and
flattens it into documents at the exact moment it crosses to production — which is where the
re-typing happens. The seam to own is the handoff, not their internal tooling.

**Key encouragement:** Mann already built software for themselves. They are not
tool-averse — they're integration-starved.

## The insight

holdcrew-casting already **is** a CD system missing only a CD login:
- board (roles / candidates / tapes / flags) = the session, organized
- pipeline (shortlist → recco → approved → booked → confirmed) = the selects lifecycle
- `present.html` lookbooks = the client presentation they assemble by hand today
- the Job Log seam = the booking handoff production re-types today

What's missing is *whose hands it's in* and *how a session gets into it*.

## The play — phased by proof, not by build

### Phase 0 — Concierge pilot (zero build, zero ask of Mann)
Next real Mann-cast job: Mann sends **the exact package they already send**. We import it
(`import-nesquik.js` generalized + Claude extraction for the current-era docs — extraction
already proven on the Grammarly booking sheet, 14/14 talent). Eric runs selection in the app
for real. Then show Steven/Sarah the result: their session as a live board, the client lookbook
link, the booked cast landing on a call sheet untouched by human re-typing.

**The demo already exists:** the NESQUIK board is their own 2019 session resurrected as
software. Open it in front of them. That's the pitch — "this is what your next session could
hand your clients the moment it wraps."

### Phase 1 — Mann tenant + import wizard
`mann.casting.holdcrew.com`. New tenant *type*: **casting house** (multi-client, vs today's
production-company tenants). The wizard = drop zone (docs + videos + whatever) → Claude
extraction → an editable **review grid** (the runsheet, reborn) → commit to board.
Mann's carrot: the moment a session is loaded, *every* client deliverable is done — lookbook
links, requested/minor flags, paired reads, archive. Kills their post-session package assembly.
CDs free (supply side, like crew); production is the payer — consistent with the subscription
model.

### Phase 2 — The handoff seam (the HoldCrew strategy)
"**Send to production**" — a Mann project publishes to a production tenant's casting job
(structured copy or shared view; small build — same app, two tenants). Booked → Job Log →
call sheet. Every Mann client that receives a lookbook link is a HoldCrew lead; the CD side
becomes the top of the growth funnel, mirroring the crew-product thesis.

### Phase 3 — Session Runner (only if Mann pulls for it)
Session-day capture at the source: check-in tablet issues slate numbers, tags role/pairs,
REQUEST/minor at the door; director OK ticks live; camera files match by slate number.
Kills the runsheet entirely. **Do not build speculatively** — the 2019 evidence is stale and
their current session-day tooling is unknown.

## Recon (Eric → Steven/Sarah; updates the June checklist)
1. A **current-era session package** — what does the post-session handoff look like *now*?
   Still folders of MP4s + a doc? (Shapes the Phase-1 extractors.)
2. **What their homemade DB is** (who built it, what it runs on, can it export JSON/CSV).
   A structured export beats PDF parsing; PDFs remain the proven fallback.
3. Would Sarah run one session through a wizard herself — or should the first one be
   concierge (us importing, them watching)?

## Non-goals (carried forward, still right)
No agent interface, no breakdowns out, no fighting Breakdown Services / Casting Workbook for
the submission layer. The seam is session → selects → presentation → booking → production.
