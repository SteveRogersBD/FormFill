# Resume studio

The self-hosted ONLYOFFICE document server has been provisioned separately on Google Cloud. See [deployment and operations](infra/onlyoffice/README.md). The extension still uses the editor described below until the authenticated DOCX integration is implemented.

Open **Resume library & editor** in the dashboard, or **Edit resume for this job** in the extension panel. The job-page editor floats above the application and can be dragged by its header or resized from its bottom-right corner.

## Workflow

1. The default saved resume opens first. Select another version or import a PDF to start elsewhere.
2. Click directly on resume text to place the cursor and type. Select text to change its font, size, bold, italic or underline. The toolbar also provides headings, lists, alignment, line spacing, Undo and Redo. **Fit width** adjusts the viewing size without changing print width; **100%** shows the document at its print width.
3. Expand **Ask AI to edit this resume** and review the full JD, or paste it if needed. Optionally write an instruction and choose **Whole resume** or **Selected text only**. Allow Gemini, then press **Auto edit resume**. The configured Firebase AI Logic connection is reused; no new Gemini key or Python server is needed. AI receives the current document text and full JD, not the PDF file.
4. Review the before/after text and accept or reject the proposal. AI changes are matched against the exact source text, and selection edits leave surrounding text intact. Formatting outside changed ranges is preserved; replacement text inherits formatting at the edit position. Use Undo to restore an accepted revision. AI is instructed to preserve facts and avoid invented qualifications; review its wording before using it.
5. **Save new version** keeps the original. **Replace selected version** explicitly replaces it after confirmation. **Set saved version as default** changes future application uploads without modifying dashboard facts.
6. **Print preview** shows the actual paginated PDF. **Use for this application** exports the current document, selects that PDF for this tab and attempts to attach it using the existing upload handler. It does not submit the application or save the draft to the library. Later Autofill uses that application choice ahead of the default. **Download PDF** remains available for manual uploads.

The editor shows a continuous Letter-width document so typing stays fluid. PDF export positions selectable text from the rendered document, preserving its fonts, styles, alignment and lists. Print preview shows final page breaks. Saving a version stores editable text and formatting alongside this PDF. The editor uses [Tiptap's text editing extensions](https://tiptap.dev/docs/editor/extensions/text-styling).

The library is account-scoped in Firestore (`users/<uid>/resumes` and `resumeSettings/current`); PDFs use the existing private Storage path. The first library visit preserves the current uploaded resume. New dashboard PDF imports become the default while retaining older uploads. Resume editing never writes back to dashboard profile facts.

Older PDF-only versions and new imports are converted locally into editable text, including sections the profile parser does not recognize. Arbitrary original PDF layouts and LaTeX source are not edited in place. Correct imported formatting once, save an editable version, and future openings restore that text and formatting. Image-only PDFs require manual entry because OCR is not included. If initial conversion fails, the editor explains that it is starting from saved profile information instead.

Application draft text, formatting and selected attachments live in account/tab-scoped `chrome.storage.session`. Reopening the editor on the same job restores the editable document during that session. Save a version to retain it after an extension reload or browser restart. Cloud permission is not restored.

## Setup and manual verification

Run `npm run build`, reload ApplyAI at `chrome://extensions`, then refresh the job page. Keep using the same `dist` folder. Approve Chrome's site-access prompt when opening the editor on a new application host. Deploy the included Firestore rules for a different Firebase project before saving versions (`firebase deploy --only firestore:rules`). Existing Storage rules already cover resume PDFs.

- Open the dashboard library: the existing upload should appear once as the default, with its full text in the editable document.
- Import another PDF, review its content, save a new version, reopen the library, and verify both versions remain. Changing the default should persist after reopening.
- Click a sentence and type a change. Select words, apply bold and a different font/size, then Undo and Redo. Try headings, lists, alignment and line spacing. Open Print preview and confirm Download matches it and dashboard facts remain unchanged.
- On a job page, open the floating editor. Verify moving/resizing/closing it preserves the application layout and reopening restores draft text.
- Review the JD and ask AI to revise only a highlighted sentence. Accept the changes and verify surrounding text and styles remain, then Undo. Reject a second proposal and confirm the document is unchanged. Missing JD, disabled cloud permission and provider/network failures should keep manual editing available.
- Choose **Use for this application** and check the filename on the site's resume upload. Then run Autofill and confirm it keeps that choice. On a different job tab, Autofill should use the default instead. Do not submit a real application merely to test the editor.
- Confirm failed uploads leave the draft available with Download as a fallback. Replacing a version changed in another editor should be rejected rather than overwriting newer work.

Arial-style text uses bundled Liberation Sans fonts. Times New Roman and Courier New use standard PDF fonts with narrower character coverage. Unsupported characters produce an export error instead of silently disappearing. Temporary application attachments are capped at roughly 6 MB; saved PDF uploads remain capped at 10 MB. Browser-session storage may also fill across many application tabs.

## Verification notes

The production build and TypeScript checks pass. Browser checks exercised cursor typing, replacing selected text, Undo, bold/font/size changes and generated PDFs. The one-page export was visually inspected; a longer export retained all 70 test lines across three pages. Local checks verified selection-only AI edits, preservation of bold/alignment, source immutability, rejection of stale/duplicate edits and unsafe links, import of custom sections, and persistence of document formatting in saved versions. Live Gemini generation and upload to an external job portal were not exercised in these synthetic checks.

The existing suite reports 179 passed, 35 failed and one skipped. A detached checkout of the starting commit reports the same failing test names and counts. Most are stale workflow expectations; they were not changed as part of resume editing.
