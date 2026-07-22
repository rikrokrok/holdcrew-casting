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
**Shape rule (2026-07-22, feeds the talent layer): extraction output is TWO layers —
identity (who: name/agency/contact/dob/union) and participation (this job: slate #, roles,
tapes, flags, OKs) — never fused.** import-nesquik.js already parses them separately and
only flattens at the final write; the wizard keeps them separate end-to-end, so when the
talent library exists the last step becomes match-or-create person → attach participation
(review grid grows a dedupe confirm: "same Marc Gammal as job X?"), and shadow profiles
fall out for free — a shadow profile IS an unclaimed identity record.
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

## Lessons from the 2026-07-21/22 build session (NESQUIK live)
1. **Casting data is many-to-many everywhere.** Every "one X per Y" assumption broke against
   the real corpus: one role per actor (secondary reads), one actor per tape (pairs), one
   pick per role in combos (roommate pairs). Model lists + optional tags, not slots.
2. **The review rhythm is the product.** Eric's flow — face → arrows → tape → shortlist —
   at keyboard speed reshaped the UI more than any feature list. Casting is visual triage.
3. **"Unimportable" documents usually aren't.** The 31-71 headsheets were fully structured
   (slate numbers hand-circled, pair letters included) — the structure was in ink, and
   vision-reading recovered 85/85. Extraction confidence should be earned per-corpus, not
   assumed away.
4. **Combo = sketchpad, board = truth.** Hypotheses (combos, role retags inside them) must
   not write through to pipeline state until deliberately committed.

## Data observed in the corpora but NOT yet modeled (candidates, not commitments)
- **Conflicts** — "list any competitive products on air" (info sheet). Legally/booking
  critical; today it'd drown in `note`.
- **Union status** — ACTRA/UDA/non + member # (info sheet). Drives rates and paperwork.
- **Availability per phase** — fit/shoot/travel yes-no + issues (info sheet).
- **Sizes/wardrobe block** — height…shoes (info sheet). Eric ruled structured attributes →
  `note` for now; revisit only if a fittings function materializes.
- **Deal terms per role/project** — usage ("1 YEAR INTERNET NA"), session/usage rates,
  per-role buyouts (booking sheet). Candidate has fee placeholders; project/role-level
  terms don't exist.
- **Callbacks as a session dimension** — tapes belong to a session (first call vs callback);
  today there's one casting_date and undifferentiated tapes. Wait for a real callback corpus.
- **Agent/agency as an entity** — agencies are free text per candidate; a booking loop
  (offers to agents) needs contactable agents.

## Function candidates (in rough leverage order)
1. **Client feedback on lookbooks** — present.html is passive; let the client tick ✓/✗ or
   comment per option, flowing back as Client-approved. Kills the email round-trip that
   exists today between Eric and his clients.
2. **Talent availability check / hold via agents** — HoldCrew's proven one-tap respond loop,
   pointed at agents ("is X available Mar 28-29?"). The casting twin of crew holds; the
   strategic bridge between casting and the Job Log.
3. **Import wizard** (Phase 1 above) — the generalized NESQUIK extractor with a review grid.
4. **Filter/search on General Call** — 85 faces is fine to scan; 200 needs name/agency/flag
   filtering. Cheap.
5. **Generate the booking sheet** — Mann hand-assembles theirs; we hold the data to emit it.
   Strong Phase-1 carrot for the CD side.

## The talent layer — free actor profiles (angle, 2026-07-22)
Incumbents: Casting Workbook (Toronto's pipe — actors PAY for profiles/media), Actors
Access/Breakdown, Casting Networks, Spotlight UK, Backstage. Head-on marketplace = wrong
fight (agents/CDs own the pipe, June non-goal stands). The wedge:
- **Talent as persistent entities** — talent library above per-project candidates
  (projects import *participations*); the CD's institutional memory across jobs.
  **Lives on the CASTING-HOUSE tenant, not production** (Eric 2026-07-22): recurrence is
  what makes matching worthwhile — Mann sees the whole Toronto pool cycle through; a
  production company casts too rarely to need a DB. Production tenants just receive clean
  sessions; match-or-create runs in the Mann-side wizard; claimed actor profiles sit above
  all casting houses (actor-owned, consent via claim).
- **Claimable profile = the info sheet that fills itself.** Imported sessions seed shadow
  profiles; the actor claims via link on a job they actually did; every later job asks only
  for deltas (availability/conflicts/look). Mann already trains actors to fill a per-job
  link — we remove the re-typing from an existing habit.
- **Performance page** — public reel + headshots + credits on a token page (Reels/Bunny
  infra nearly verbatim), the actor's free "performance webpage."
- **FREE is the strategy, not a discount** (Eric): Casting Workbook's payer IS the actor —
  they cannot match free without dying. We never needed actor revenue: supply side free
  forever (crew, talent, now actors), production pays; the actor data feeds the paid side.
  Caveat that shapes the build: free alone doesn't move the submission pipe (agents force
  Casting Workbook) — adoption accretes through OUR seam: session import → shadow profile →
  claim → next session imports itself. No one has to leave the incumbent for it to grow.
Sequence: after Mann Phase 0/1 — the talent-library refactor is the prerequisite and the
import seam is the seeder.

**Funding the free tier (2026-07-22):** ads considered and rejected — serving costs are
pennies per actor (Bunny storage/egress, low-traffic professional pages; 10k actors ≈
low hundreds $/mo), audience is high-value/low-volume (bad CPM math), and ads on a
performance page or lookbook destroy the polish that beats Casting Workbook. Treat the
free tier as CAC for the production-paying side. If actor-side revenue is ever wanted:
caps+transcode (Reels 600MB pattern) → freemium pro tier (longer reels, domain,
analytics) → at most an in-dashboard industry directory. Never ads on public surfaces.

## Non-goals (carried forward, still right)
No agent interface, no breakdowns out, no fighting Breakdown Services / Casting Workbook for
the submission layer. The seam is session → selects → presentation → booking → production.
