# Accessibility

PathGrid's visitor map is meant to be used by everyone, including people who use a screen reader, a keyboard or switch device, large text or reduced motion. This page records the audit of December 2026 and how the checks are kept up.

**Target:** WCAG 2.2 level AA.

## Automatic checks (run in CI on every pull request)

The tests are in `pathgrid/src/a11y.test.js`.

- **axe-core on every main screen.** The suite covers the route planner, a found route, navigation mode, the report dialog, Help, and the admin Dashboard, Buildings, Map Editor, QR Codes, Reports and Admins pages. It checks against the WCAG 2.2 A/AA and best-practice rules. Any violation fails the build.
- **Keyboard behaviour that axe can't see:**
  - The skip links work.
  - Tab stays inside an open dialog.
  - Closing a dialog returns focus to the button that opened it.
  - Ending navigation puts focus back on "Start navigation".

Colour contrast can't be measured in the test environment, because it has no layout. The browser audit below covers it.

## Browser audit: December 2026

The audit ran on a production build in headless Chromium, at phone size (390 × 844) and desktop size (1280 × 900). It covered 17 screens: 7 visitor screens and 10 admin screens.

| Check | Before | After |
|---|---|---|
| axe-core violations (34 screen checks, contrast included) | 20 checks with findings: content outside landmarks on admin pages; no main heading on the visitor map | **0** |
| Tab stays inside the "Report a problem" and "Scan a sign" dialogs | No: focus escaped to the page behind | Yes |
| Focus returns to the button that opened a dialog | No | Yes |
| Focus after ending navigation | Lost | Returns to "Start navigation" |
| Skip links | None | "Skip to route planner" (visitor) and "Skip to main content" (admin) |
| Sideways scrolling at 320 px wide (WCAG 1.4.10 Reflow) | Dashboard 59 px, Map Editor 698 px | None on any page |
| "Reduce motion" system setting | Ignored | Map jumps instead of gliding; transitions and spinners stop |
| Visible focus ring on every element reachable with Tab | Yes | Yes |
| Lighthouse accessibility (map, Help, admin login) | — | **100 / 100 / 100** |

The live site, measured with Lighthouse on phone emulation, scored 100 for accessibility, best practices and SEO, and 78 for performance. Performance is handled in a later step of the roadmap.

## Still to be checked by a person

Automatic tools find roughly a third to a half of real accessibility problems. Before a public launch, do the following on real phones:

1. **VoiceOver (iPhone) and TalkBack (Android):**
   - Plan a route.
   - Listen to the directions.
   - Use navigation mode with "Read steps aloud" on and off.
   - Send a report.
2. **Large text:** set the phone's text size to the largest setting and check that nothing is cut off.
3. **Camera re-locate:** scan a printed QR sign with the phone's real camera. This couldn't be tested headlessly.
4. **Switch Access or an external keyboard** on a tablet.

## Re-running the browser audit

1. Build the app: `npm run build` in `pathgrid/`.
2. Serve the build folder.
3. Run Lighthouse, for example: `npx lighthouse http://localhost:5000/ --only-categories=accessibility`.
4. Or inject `axe-core` (already a dev dependency) into any page and call `axe.run()`.
