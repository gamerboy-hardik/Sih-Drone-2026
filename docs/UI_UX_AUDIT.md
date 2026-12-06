# RAKSHA AI Dashboard UI/UX Audit

**Review date:** 6 December 2026

**Scope:** recovered `dashboard/` application, especially the map, mission console, overview, vision/evidence, survivor, alerts, and navigation workspaces.
**Review basis:** source inspection and the user-provided browser screenshots from the local dashboard (`127.0.0.1:3011`). The screenshots showed Pi/camera/detector/evidence status, the mission queue, a SITL aircraft position, and the map. No new flight, mission, or Pi control action was issued during the review.

## Executive summary

The project has a useful, information-dense command-center layout, but several screens gave stale or illustrative information the visual treatment of live operations. The most important issue was map scale: current PX4 SITL telemetry was around `47.3973, 8.5565`, while demonstration survivor/map points were around `19.04, 73.02`. A single auto-fit therefore zoomed far out across Europe and India, making the aircraft appear far away from the scenario. The map also refit repeatedly on telemetry changes, which could override an operator's chosen pan/zoom.

The dashboard had several high-risk clarity issues: a presentation HQ marker appeared outside the presentation map view; stored records were called live detections; sample alert timestamps counted down from arbitrary “minutes ago” values; the vision screen showed REC/HUD/BBOX/live language for stored evidence; and the mission screen had low-contrast headings and did not explain remote waypoint distance before queueing. These have been corrected in the source described below.

## Review findings and disposition

| Priority | Finding | User impact | Change |
|---|---|---|---|
| P1 | Live SITL telemetry and scenario locations were included in one fit-bounds set. | Map zoomed across continents; aircraft looked far from the rescue sector. | Added focused views: Live flight, Mission route, Detections, and Response demo. Each view fits its own data. A remote mission (>5 km from fresh aircraft fix) is not combined with aircraft bounds. |
| P1 | Viewport fit ran when telemetry coordinates changed. | The map could keep taking control back from the operator. | The map fits when the selected focus/data changes. In Live flight, a separate optional follow control pans to the aircraft without repeated fit-bounds. |
| P1 | Queue UI did not compare first mission waypoint to fresh SITL telemetry. | A route could be queued thousands of kilometres from the simulated vehicle start position. | Added Haversine distance warning and disabled draft queue when the first waypoint is >10 km from fresh SITL position. Queue also stays disabled when no fresh connected SITL fix is available. |
| P1 | Mission execute/cancel action happened directly from a button. | A click could queue/cancel without the operator seeing the resulting action. | Added a modal confirmation describing the request, simulation-only scope, keyboard Escape dismissal, focus, and backdrop dismissal. Current active mission state was not changed by this UI review. |
| P1 | The demo HQ pin was rendered regardless of selected map context. | Presentation content appeared on the live flight/map view. | HQ, hazards, survivors, and replay animation are restricted to Response demo focus. |
| P1 | Alert screen said “Real-time” and used static examples with fabricated relative ages. | Example incidents could be mistaken for current emergency dispatches. | Renamed to Emergency response examples, replaced relative ages with “Scenario example,” and states that status changes are local and do not dispatch responders. |
| P1 | Vision screen showed REC, HUD/BBOX ON, and “CAMERA + AI LIVE” in fallback states. | Stored evidence or a snapshot could be mistaken for a live recording or inference overlay. | Reframed as Vision and evidence review. Distinguishes camera service, camera snapshot, stored evidence, no source, and simulated thermal color effect. Removed the false recording and inference overlays. |
| P2 | Survivor examples used Venice coordinates while the presentation map used Maharashtra. | Selecting or comparing screens produced unrelated geography. | Moved the sample survivor markers into the same illustrative Maharashtra sector. These remain clearly labelled scenario examples; photos remain credited reference images. |
| P2 | Survivor “Override” button had no action. | Control looked available but did nothing. | Replaced it with a working “Reset status” action that restores that local scenario card to its initial state. |
| P2 | Mission form headings/body text were dark on near-black panels. | Text was difficult to read in the supplied mission screenshot. | Increased text contrast and tuned warning/confirmation surfaces in `missions.module.css`. |
| P2 | Fixed map height could be clipped by short viewports and footer. | Map controls/content were not reliably visible on laptop/mobile layouts. | Map height now uses viewport-aware clamps and a separate small-screen rule. |
| P2 | Sidebar labels were truncated at desktop widths. | Operators could not identify several workspaces by their full names. | Expanded the desktop rail and tightened grid/icon spacing while preserving the collapsible and mobile-horizontal layouts. |
| P2 | Map could look blank when basemap tiles stalled; previous fallback timing could hide too early. | Operator had no indication whether tiles were loading or unavailable. | Added explicit tile loading, ready, and unavailable messaging with a 12-second timeout and kept local operational overlays usable. |
| P3 | Overview described stored API rows as live detections/telemetry. | Historical event rows could be read as fresh observations. | Reworded to “Stored detection records,” “Operational map,” and “Latest vehicle telemetry.” |

## How the changes work

### Map context isolation

`MapComponent.tsx` now provides four selectable map contexts. The default is Live flight, which centres on the latest **fresh** and connected telemetry fix. Mission route fits the saved mission points independently and only includes aircraft position when it is within 5 km. Detections fits stored geolocated event records. Response demo renders only static presentation geometry and has separate replay controls. The current aircraft marker is never described as a survivor coordinate.

The optional follow control moves the map to a new aircraft position while leaving zoom intact. Turning follow off leaves the operator's viewport alone. The stale telemetry check uses a 30-second age limit and rejects implausible future timestamps. Invalid/missing coordinates do not appear at `(0,0)`.

### Mission route mismatch handling

The mission console refreshes mission state and the latest vehicle telemetry every two seconds. A connected, valid-coordinate PX4 SITL fix must be no more than 30 seconds old. The first route point is measured with the Haversine formula. Drafts remain saveable, but queueing is disabled if there is no fresh SITL fix or the first waypoint is more than 10 km away. The warning explains the distance/condition so the operator can correct route geography. This UI guard complements backend/worker simulation gates; it is not a flight safety certification.

### Presentation/live data boundaries

Presentation survivors, alerts, and replay remain available for a demo, but their headings, timestamps, photos, and map context identify them as examples. Stored evidence has a “not a live frame” label. A camera snapshot is identified as a snapshot, and the UI no longer draws a recording indicator or claims that the dashboard itself added inference boxes. The thermal-colored image remains a color effect, not a thermal camera.

## Files changed

- `dashboard/src/components/MapComponent.tsx` — focus views, separate viewport sets, map-follow behavior, tile state, remote mission warning, presentation-layer isolation.
- `dashboard/src/components/MapComponent.module.css` — responsive viewport sizing, focus controls and map status/warning styles.
- `dashboard/src/app/map/page.tsx` — explicit stored-record/source descriptions and map view framing.
- `dashboard/src/components/Sidebar.module.css` — more room for workspace labels and responsive spacing.
- `dashboard/src/app/missions/missions.module.css` — contrast, responsive grid, warnings, and action dialog.
- `dashboard/src/components/MissionConsole.tsx` and `dashboard/src/app/missions/page.tsx` — fresh telemetry guard, distance checks, visible warnings, action confirmation.
- `dashboard/src/components/EmergencyAlertsView.tsx` — example-only alert semantics and non-live timestamps.
- `dashboard/src/app/live/page.tsx` — camera snapshot/evidence/source labels and removal of false REC/HUD/BBOX indicators.
- `dashboard/src/components/RakshaSurvivorsView.tsx` — aligned sample geography and working local reset action.
- `dashboard/src/components/CommandCenter.tsx` — stored/latest labels.
- `docs/PROJECT_REPORT.md` — expanded Pi/Windows architecture and current evidence/limitations.

## Verification and limits

- Reviewed the source logic for map bounds, focus-controlled layers, mission freshness/distance handling, visible labels, and responsive CSS.
- Dashboard ESLint passes after excluding the configured `.next-recovered` generated output. The generated route types had previously been linted as app source and produced unrelated lint errors.
- Dashboard optimized production build passes with `npm run build -- --webpack`; all 15 static-generation workers completed. The default Turbopack build hit a Windows `EPERM` while writing Next.js route output, so the verified production build used the webpack path.
- Backend API and launcher tests pass: 48/48.
- Pi Python unit tests pass: 92 passed, 2 skipped. The skipped tests require `TEST_DATABASE_URL` and a test PostgreSQL/PostGIS database.
- `git diff --check` passes. A source scan for common Pi/GitHub credential patterns found no matches; secret files are excluded from the sync.
- The screenshot evidence was static and captured by the user. The map showed the European SITL aircraft coordinates alongside Maharashtra presentation data; the mission view showed an active mission and a completed mission. We did not stop, restart, edit, queue, cancel, or otherwise alter that runtime mission.
- UI changes have not been manually re-opened in the browser during this pass. The prior computer-use session ended because the browser URL could not be verified safely; the review proceeded from supplied screenshots and source. Browser-level interaction/visual regression remains an explicit follow-up.
- No Raspberry Pi camera/inference/evidence pipeline, PX4 SITL, Gazebo, physical Pixhawk, or flight was tested as part of this UX work. Do not infer operational readiness from this report.

## Suggested follow-up checks

1. Open `/map`: verify the live aircraft stays local and follow can be toggled; select Mission route, Detections, then Response demo and confirm the map never combines those coordinates by default.
2. In `/missions`, verify queue is disabled without fresh SITL GPS and for a far-away first point; confirm dialog Escape/backdrop/cancel behavior. Do not confirm a mission while another real demonstration is active.
3. Open `/live`, `/alerts`, and `/survivors`: confirm source badges, example labels, photo credit, and reset behavior.
4. Run lint and a production build after reinstalling dashboard dependencies, then inspect the built UI at desktop and narrow mobile widths.
5. Separately re-validate Pi delivery, current hotspot addresses, WSL PX4/Gazebo, and database persistence with the hardware owner/operator.
