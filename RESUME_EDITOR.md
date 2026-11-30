# Resume studio

Open **Resume library & editor** in the dashboard, or **Edit resume for this job** in the extension panel. The job-page editor floats above the application and can be dragged by its header or resized from its bottom-right corner.

## Workflow

1. The default saved resume opens first. Select another version or import a PDF to start elsewhere.
2. Check the editable content against the PDF preview. Existing uploads retain their original PDF until content changes. Editing generates a clean, selectable-text PDF; arbitrary uploaded PDF layouts and LaTeX source are not edited in place.
3. Expand **Job context** to review the full JD, or paste it if the application has none. Optionally write an instruction, allow Gemini, then press **Auto edit resume**. The configured Firebase AI Logic connection is reused; no new Gemini key or Python server is needed.
4. Review the before/after text and accept or reject the proposal. **Undo last edit** restores the previous content. AI changes preserve contact details, employers, dates and education, and cannot introduce skills absent from the selected resume. Review rewritten claims before using them.
5. **Save new version** keeps the original. **Replace selected version** explicitly replaces it after confirmation. **Set saved version as default** changes future application uploads without modifying dashboard facts.
6. **Use for this application** selects the exact preview PDF for this tab and attempts to attach it using the existing upload handler. It does not submit the application or save the draft to the library. Later Autofill uses that application choice ahead of the default. **Download PDF** remains available for manual uploads.

The library is account-scoped in Firestore (`users/<uid>/resumes` and `resumeSettings/current`); PDFs use the existing private Storage path. The first library visit preserves the current uploaded resume. New dashboard PDF imports become the default while retaining older uploads. Resume editing never writes back to dashboard profile facts.

Text-based PDF imports can miss content. **Read PDF with AI** reuses the existing resume extraction flow to recover editable details from the source PDF, with cloud permission. Review all extracted fields before tailoring. Image-only PDFs still require manual entry; OCR is not included.

Application draft text and selected attachments live in account/tab-scoped `chrome.storage.session`. Reopening the editor on the same job restores the editable text during that session. Save a version to retain it after an extension reload or browser restart. Imported source PDF bytes are held in the open editor until saved; reimport an unsaved source PDF if needed after closing. Cloud permission is not restored.

## Setup and manual verification

Run `npm run build`, reload ApplyAI at `chrome://extensions`, then refresh the job page. Keep using the same `dist` folder. Approve Chrome's site-access prompt when opening the editor on a new application host. Deploy the included Firestore rules for a different Firebase project before saving versions (`firebase deploy --only firestore:rules`). Existing Storage rules already cover resume PDFs.

- Open the dashboard library: the existing upload should appear once as the default, and its original PDF should render.
- Import another PDF, review its content, save a new version, reopen the library, and verify both versions remain. Changing the default should persist after reopening.
- Edit a bullet, skill, link, and education field. Confirm the PDF updates, Download matches the preview, Undo restores content, and dashboard facts remain unchanged.
- On a job page, open the floating editor. Verify moving/resizing/closing it preserves the application layout and reopening restores draft text.
- Review the JD, send a narrow instruction, accept the AI changes, then Undo. Reject a second proposal and confirm the draft is unchanged. Missing JD, disabled cloud permission, and provider/network failures should keep manual editing available.
- Choose **Use for this application** and check the filename on the site's resume upload. Then run Autofill and confirm it keeps that choice. On a different job tab, Autofill should use the default instead. Do not submit a real application merely to test the editor.
- Confirm failed uploads leave the draft available with Download as a fallback. Replacing a version changed in another editor should be rejected rather than overwriting newer work.

Supported PDF fonts cover common Latin, Greek and Cyrillic text. Unsupported characters produce an export error instead of silently disappearing. Temporary application attachments are capped at roughly 6 MB; downloaded original PDFs and saved uploads remain capped at 10 MB. Browser-session storage may also fill across many application tabs.

## Verification notes

The production build and TypeScript checks pass. Local smoke checks exercised original-version migration, copies, explicit defaults, replacement conflicts, upload rollback, account separation, AI proposal validation, PDF text extraction, accented text and seven-page pagination. The sample PDF was rendered and visually inspected. Chrome loaded the signed-in library and existing PDF preview. The real job-page launch reached Chrome's site-access prompt; floating interactions and a live tailored-PDF upload still need the manual steps above.

The existing suite reports 179 passed, 35 failed and one skipped. A detached checkout of the starting commit reports the same failing test names and counts. Most are stale workflow expectations; they were not changed as part of resume editing.
