# Resume studio

## LaTeX resume workspace

Open **Edit resume for this job** to see the source editor and PDF preview. **DOCX editor** in the format navigation opens the Word-style studio described below.

1. Use **Import .tex template** to open a handmade, standalone pdfLaTeX template, or start from the included Letter-size template. File imports that depend on external images or other project files need to be made self-contained first.
2. Open **Generate from a job description** and review the full description. Add any missing experience and an optional instruction. Allow Gemini and select **Generate resume**. One request uses the template, saved profile, and entered context to produce a full LaTeX document.
3. Edit the source on the left. The right pane recompiles after an idle pause and keeps the last successful PDF if there is a compile error. **Recompile** retries on demand.
4. Save the current source and PDF together, download either file, or use the PDF on the current application. Saved versions are available in the LaTeX version selector and can be made the default.

Deploy the Google Cloud compiler with the existing document service using the [deployment script](infra/onlyoffice/deploy-application.ps1). Then rebuild with `npm run build` and reload ApplyAI. To check the workflow, edit the title in the source pane, wait for it to appear in the PDF, introduce and fix a LaTeX error, then save and reopen the version.

## Cover letters

Open **Edit cover letter** from ApplyAI on a job page. The editable DOCX opens from your saved template or the built-in starter. **Upload DOCX template** opens your own file and remembers the original for **New from template**. Edit the document directly, or enter an optional prompt and select **Ask Gemini** to review proposed edits based on the current letter, saved profile and captured job description.

The resume and cover letter windows stay open independently. Select either action again in the side panel to bring its window forward. The dashboard's **Cover letter library** opens saved letters. Use the editor to make changes, preview or download PDF and DOCX, and save named versions.

The letter library uses the same authenticated document service with separate saved records and files. Deploy using [the existing application script](infra/onlyoffice/deploy-application.ps1), rebuild, reload ApplyAI, and verify that saving and reopening a letter leaves the resume default intact.

## DOCX editor

Open **Resume library & editor** in the dashboard or **Edit resume for this job** in the extension panel. The studio uses self-hosted ONLYOFFICE in the existing floating, draggable and resizable workspace.

## Workflow

1. The default resume opens first. Choose another saved version if needed. DOCX versions reopen directly with their formatting. Legacy PDF-only versions use their full selectable text or existing editable document to populate the compact Letter-size template.
2. **Import DOCX or PDF** accepts files up to 10 MB. DOCX keeps its existing layout. PDF import extracts text locally and places it into the template; it does not recreate the original PDF layout. Review content, spacing and page count. Image-only PDFs require OCR elsewhere or manual entry.
3. Click on the document and type. ONLYOFFICE provides fonts, lists, tables, margins, visible pages, page count, Undo/Redo and **Insert → Link**. Typing is preserved to a private server draft after an idle pause. Closing through the studio also preserves the current draft.
4. Expand **Tailor this resume with AI**, review the full JD, optionally enter an instruction and allow Gemini. **Auto edit for this job** sends current body paragraph text and the full JD through the existing Firebase AI Logic configuration. The DOCX/PDF binary is not sent to Gemini.
5. Review before/after changes. **Apply reviewed changes** checks the source text, patches only the chosen paragraphs in DOCX and reopens it. Formatting, tabs and explicit line breaks are retained. **Undo AI change** restores the document before that revision, including formatting, after confirmation. Undo later manual text changes in the editor first. This DOCX version exposes whole-document AI tailoring rather than selection-only tailoring.
6. **Save new version** stores DOCX and a matching PDF. **Replace selected version** confirms replacement and rejects stale versions changed in another editor. **Make saved version default** updates future application uploads. Editing and saving never change dashboard profile facts.
7. **Print preview** shows the actual exported PDF and page count. Download DOCX or PDF, or choose **Use for this application** to select and attempt to attach that PDF through the existing upload handler. The job application is never submitted. Save a named version separately to keep the draft in the library.

## Setup

This workspace's ignored .env.local enables the feature:

~~~dotenv
VITE_DOCUMENT_SERVICE_URL=https://docs-35-208-66-163.sslip.io
~~~

Run npm run build. At chrome://extensions, click **Reload** on the existing ApplyAI extension using the same dist folder. Approve access to the document-server hostname if Chrome requests it. Refresh the job page and reopen the studio. Users do not need a local Python or Node server.

The hosted iframe runs ONLYOFFICE scripts outside the Manifest V3 extension environment. Only a signed document-scoped editor configuration is passed to it. Firebase ID tokens go directly to the backend in authorization headers; they are not stored in the iframe or put in URLs. Signing secrets stay on the server. The manifest permits the current document-server origin; changing the hostname also requires a manifest update and rebuild.

See [hosting and operations](infra/onlyoffice/README.md). Current Storage rules remain private and accept PDF client uploads only; DOCX access is mediated by the backend. Leave VITE_DOCUMENT_SERVICE_URL blank in another workspace to use the previous local Tiptap editor.

## Drafts and versions

Saved metadata remains in users/<uid>/resumes, with optional docxPath alongside pdfPath. DOCX masters use private documents/<uid>/ objects. PDFs use resumes/<uid>/ and remain compatible with Firebase downloads used by Autofill.

Private drafts use users/<uid>/officeSessions and document-drafts/<uid>/<sessionId>/ objects. Sessions expire after seven idle days; Firestore TTL removes expired metadata. A bucket lifecycle rule makes draft files eligible for deletion after eight days. Saved versions have different prefixes and are retained.

Chrome session storage keeps the last draft shortcut for each account/application. Reopening during the browser session resumes it. Save a named version for reliable access after reloads, browser restarts or expiry. Switching/importing another document replaces the shortcut; save a version first to keep easy access to the previous draft.

After an editor error, **Reopen preserved draft** reloads the last server copy and confirms that unsent edits may be lost.

## Manual check

1. Reload the extension and refresh the application. Open the studio and confirm the default resume and page count.
2. Import a DOCX, type a change, insert a link and adjust spacing. Check Print preview. Save a named version, switch versions, and reopen it.
3. Download DOCX and PDF. Set the version as default and check that a new application's Autofill uses its PDF. Try Use for this application without submitting the application.
4. Review the JD, allow Gemini and request a small wording change. Apply it and use Undo AI change.
5. Import a text-based PDF and review the reconstructed template. Confirm dashboard facts remain unchanged.

The studio emits technical office_* events into the existing extension diagnostic log. Backend logs report session creation, snapshot size/paragraph count, revisions, saving and failures. They omit document text, prompts, ID tokens and signing secrets.

## Verification and limits

The production build and TypeScript check pass. Live synthetic-account checks verified owner isolation, tampered-source rejection, DOCX import, PDF conversion, AI patch/Undo, save/reopen, stale replacement rejection and preservation of dashboard facts. Browser checks exercised the real studio controls, version saving, one-page PDF preview, one live Gemini proposal/application/Undo, and direct typing followed by preservation and save/reopen. Synthetic accounts/files were removed afterward.

A live external application upload remains a manual check; no job application was submitted. Cover-letter creation is a later feature. PDF reconstruction is not lossless, and long resumes can span multiple pages; the editor and exported PDF show the actual page count.
