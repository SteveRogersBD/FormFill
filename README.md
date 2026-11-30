# ApplyAI prototype

DOCX resume editing, version saving, reviewed AI changes and PDF export are available in [Resume studio](RESUME_EDITOR.md), backed by self-hosted ONLYOFFICE.

ApplyAI is a Manifest V3 Chrome extension prototype. It stores the original PDF in Firebase Storage and the user-reviewed profile and application history in Firestore. PDF text extraction happens in the browser; extracted fields are suggestions until the user checks and saves them.

## 1. Configure Firebase

1. Create a Firebase project and add a Web app. Copy its web configuration into `.env.local` using `.env.example` as a guide. The Firebase web API key is a public client identifier; security comes from Firebase Authentication and rules, not keeping this value secret.
2. In Firebase Authentication, enable Google as a provider.
3. Create a Firestore database and a Cloud Storage bucket.
4. Deploy the included per-user rules:

   ```sh
   npx firebase-tools deploy --only firestore:rules,storage
   ```

5. Set `VITE_FIREBASE_AUTH_HELPER_URL` to `https://<project-id>.web.app/auth-helper.html`. The included helper page is needed because Google popup sign-in in a Manifest V3 extension uses an offscreen document and a hosted page.
6. Build and deploy the helper page to Firebase Hosting:

   ```sh
   npm run build
   npx firebase-tools deploy --only hosting
   ```

7. Install the extension from `dist` at `chrome://extensions` with Developer mode and **Load unpacked**. Copy its extension ID. In Firebase Authentication’s authorized domains, add `chrome-extension://<extension-id>` and the Hosting domain. Reload the extension after changing configuration.

The Firebase project's Hosting domain must be on `web.app` (or you must add the alternate origin to the manifest's frame and host allowlists). Enable Google sign-in for that domain in Firebase Authentication.

## 2. Run locally

Use Node.js 24.12 or newer and install dependencies:

```sh
npm install
npm run dev
```

The Vite server gives you the dashboard for UI work. For the extension, run `npm run build` and load `dist` as an unpacked extension. The controlled form is served at `/test-form.html` by the Vite server and is also copied into `dist` for preview hosting.

## 3. Try the prototype

1. Open ApplyAI and sign in with Google.
2. Upload a text-based PDF resume. The browser extracts a first pass for name, email, phone, links, location, education (degree and major), current role, skills, experience, projects, and achievements. Add your target role in the dashboard as a guided profile detail. Scanned image-only PDFs need OCR, which is not included. You can still edit or enter details manually.
3. Review and edit all fields, then save. The PDF is uploaded to `resumes/<uid>/...`; profile JSON is saved under `users/<uid>/profile/current`.
4. Open the demo form at `https://<project-id>.web.app/test-form.html` or from the Vite server. Click the extension icon, then **Scan and analyze with AI**. The extension stages the application, loads your saved facts and full context, uses saved facts, then local AI, then approved cloud AI for questions still unanswered, and shows the combined answers. Optionally enable **Allow cloud AI** before scanning. If job context is missing, paste the full JD in the workspace and choose **Analyze answers again**. Edit answers, approve sensitive answers and written drafts, then choose **Fill reviewed answers** once required questions are ready. After reviewing the filled form, use the separate **Submit application** button or submit directly on the job site. The extension checks the current questions and answers, native form validity and a unique final submit button before sending. Forms spanning multiple frames or without an identifiable form/submit button need manual submission. A request is not proof of acceptance; check the site confirmation before marking the record submitted. Cover-letter tailoring is deferred; complete those fields manually.
5. After manually submitting a real application, use **I submitted this application** to save it. The dashboard lets you change status or delete the record.

Under **Equal Employment → Edit → Right to work**, save work authorization and the separate **now or in the future** employer-sponsorship answer, then choose **Update**. The combined answer maps directly to the Illumio/Ashby immigration-case question; current-only and future-only sponsorship remain separate. Existing profiles leave the combined answer unset until you choose it. After updating from an older build, deploy the updated `firestore.rules` (`npx firebase-tools deploy --only firestore:rules`) so Firestore accepts the new preferences, reload the extension, and update your answers. Rescan the application and approve these consequential answers in the panel before filling.

## Profile dashboard

The dashboard is an overview with Personal, Education, Work Experience, Skills, and Equal Employment section tabs. Each section's edit button opens a drawer. **Update** saves that drawer's reviewed changes; **Cancel**, the close button, or Escape discards the draft. Network or validation errors keep the draft available for correction and retry. Application history and resume upload remain available from the dashboard navigation and tools.

Work Experience supports separate entries for job title, company, job type, location, start month, end month, current employment, summary, and description bullets. Add or remove roles and bullets inside the drawer. A current role has no end date; an end month cannot precede its start month. Existing plain-text experience is converted on read into structured entries, retaining unstructured notes for review. Explicit `Job title at Company` headings are grouped into roles; missing employer, date, location, or job type is not invented. The next profile save persists the structured version. Autofill and AI prompts format these entries as readable career evidence.

Equal Employment includes the reference's common questions: desired work countries, U.S. citizenship, work authorization, combined sponsorship, authorization basis, disability, LGBTQ+ identification, gender, veteran status, race/ethnicity, Hispanic/Latino identification, and sexual orientation. Other standing questions remain in the same drawer. Missing answers display **Not provided**; demographic sharing defaults to off and still requires your opt-in. New answers require the current Firestore rules to be deployed before saving.

## Site access

Open ApplyAI from its toolbar icon while the job page is active. On the first scan for a site, ApplyAI shows an **Allow access to [site]** button in its side panel. Click it, approve Chrome's permission prompt, and ApplyAI scans the page. If the application is embedded from another ATS site, ApplyAI asks separately for that site too. Permissions remain until revoked in `chrome://extensions` → **ApplyAI** → **Details** → **Site access**. ApplyAI does not request access to every site.

## Resume import and saving

The optional [Resume studio](RESUME_EDITOR.md) adds multiple saved versions, an explicit default, direct on-document typing and formatting, PDF print preview/download, and reviewed Gemini tailoring with an optional instruction and the full JD. Open it from the dashboard or as a floating editor on the job page. Saving a resume version does not overwrite dashboard facts; using a draft for one application is separate from saving it.

Local PDF import recognizes separate company-first job headings and groups project titles with their descriptions. After selecting a PDF, **Extract resume with AI** can extract the full profile into separate job records and project blocks through Firebase AI Logic. Local AI runs first when available. **Allow cloud resume extraction** explicitly permits sending the complete resume text to cloud AI if local extraction cannot complete. Review every extracted detail before saving. Project descriptions can span multiple lines; separate projects with a blank line in the editor.

**Save imported resume** uploads the PDF to Storage and then saves the reviewed fields to Firestore. Missing buckets, denied uploads and upload retry limits now report actionable errors. **Save profile only** saves the fields to Firestore without uploading the selected PDF, allowing scans while Storage is unavailable. The selected PDF will not be attached to applications in that mode; select and save it again after Storage is configured. A $300 trial credit still needs an active billing account linked to the Firebase project before Storage can be provisioned.

## Firebase account and AI billing

The active CLI target is `apply-ai-34486`, owned by `cd43641@truman.edu`, with its existing `apply-ai-34486.firebasestorage.app` bucket. Keep the Web app settings in the ignored `.env.local` aligned with that project. The sign-in helper is hosted at `https://apply-ai-34486.web.app/auth-helper.html`.

`VITE_FIREBASE_AI_BACKEND=agent-platform` uses Firebase AI Logic with the Agent Platform Gemini API (formerly Vertex AI), billed through the project's linked Cloud Billing account. Set `VITE_FIREBASE_AI_LOCATION=global`. The alternative `google` backend uses the Gemini Developer API, whose prepayment balance is separate from Google Cloud credits. Credit eligibility depends on the account and Google's current terms. All planner, connection-check and resume-extraction calls share the selected backend. Cloud resume extraction uses Firebase typed output schemas; Zod still validates returned facts and field constraints before review.

After changing the Firebase Web app or backend, rebuild and reload the unpacked extension. If App Check rejects the new installation, register the token shown by that extension under the active project's Web app; do not disable App Check.

## AI behavior

The extension runs a linear LangGraph workflow: **scan every current question → collect full context → select one model → generate the complete answer plan once → validate and review in temporary memory → fill and verify**. LangChain Core wraps generation and structured parsing. No Python server is required. Filling and submission remain separate actions.

Every scanned question is sent, including optional questions, existing answers, upload controls and cover-letter fields. The request contains field types, instructions, visible options and constraints; the entire extracted JD; nonempty facts from the reviewed dashboard profile; and permitted standing answers. Profile fields with no value and internal storage paths are omitted. The application planner does not send resume text. The dashboard profile is the source for career history, skills, projects and education. No context is truncated to fit a device model. The model returns final answer text or an exact offered option, with supporting context references. Missing facts produce an explicit request for applicant input. Uploads and cover letters remain manual. Applicant edits and existing page answers are preserved.

Choose the on-device model only when the entire prompt and response schema fit its measured capacity; otherwise choose the approved cloud model before generation. There is one generation attempt per analysis. A failure, missing answer, duplicate ID or invalid result is reported without making another automatic AI call. The panel displays questions sent, unique results returned, answers prepared, missing answers and manual controls. You can edit the temporary plan or explicitly analyze again.

Cloud consent covers questions/options, full JD, nonempty dashboard profile facts (including contact/location), and standing answers allowed by sharing settings. Saved EEO values are excluded unless EEO sharing is enabled. Resume text is not part of application planning; the separate, explicitly consented resume-import feature may send resume text to cloud AI when local extraction cannot complete. AI answers are marked for review with their source context shown before filling. Storage paths never enter model prompts. There is no remote graph checkpoint or LangSmith tracing configured.

The scanner extracts JD content or JobPosting structured data and attempts to read an associated posting with existing site access. AI can still use available profile context for factual questions if the JD is unavailable. Paste a missing job description in **Job and profile context** before generating written drafts. Keep work history, skills, projects and education current in the dashboard profile; those reviewed facts supply career evidence whether or not a PDF is saved.

The application, plan, edits, approvals, full context and field results persist in account-scoped `chrome.storage.session`. Reopening the panel restores them without another AI call. **Discard**, signing out, or ending the browser session clears temporary data. Cloud consent is not restored. **Fill reviewed answers** requires all required answers to be ready. When gaps remain, **Fill prepared answers** explicitly enters only valid, approved answers and leaves the rest unchanged. A missing essay or unapproved sensitive answer does not prevent this action from filling contact details. Before filling, the extension checks the application tab and validates each target against its current control, then reads accepted state back after page handlers run. Changed or inaccessible controls are skipped individually. Newly revealed questions require another scan. ATS server acceptance and file-upload processing still need manual review.

Enable Firebase AI Logic and configure/enforce App Check for cloud AI. `VITE_FIREBASE_AI_MODEL` optionally overrides the default `gemini-3.5-flash-lite`. On-device inference requires compatible desktop Chrome and a downloaded Prompt API model; the panel does not automatically download one. Tests cover mocked adapters, controlled React forms, the inspected Apex application question structure and full public JD, PDF extraction, and session restoration. The opt-in `src/__tests__/plannerLive.test.ts` sends fictional applicant data and the Apex JD through the configured Firebase backend, verifies every question has a result, then fills and verifies all answerable controls in a local fixture. Run it with `APPLYAI_LIVE_AI=1` and `APPLYAI_LIVE_DEBUG_TOKEN` set to a registered temporary token; remove the registration afterward. It makes one billable generation and never submits an application. Regular `npm test` skips that live request.

**Python is not required for extension autofill.** The extension sends saved Firebase profile/preferences as context alongside every question in one model request. A service-account JSON is an administrative/backend credential; it is never bundled into the extension. The configured Firebase web API key is used by the client SDK. You do not need to paste a separate Gemini API key into the extension when using Firebase AI Logic.

Use **Check AI connection** in the side panel before troubleshooting model answers. It verifies App Check and sends one small synthetic cloud prompt with no application/profile data. This separate diagnostic does not fill or submit anything. If it fails, the panel explains API activation, App Check, model or quota failures instead of only saying the AI plan failed. In Firebase Console, open **AI Services > AI Logic > Get started**, choose **Gemini Developer API**, and complete setup if it has not already been done. For this unpacked debug build, register the debug token printed by this extension's console under **App Check > Apps > Manage debug tokens**. A dashboard web page can have a different browser token; registering its token alone does not establish extension access. See [Firebase AI Logic setup](https://firebase.google.com/docs/ai-logic/get-started?api=dev) and [App Check debug registration](https://firebase.google.com/docs/app-check/web/debug-provider). Enable **Allow cloud AI** before analysis to permit the complete application request to use cloud AI when the local model is unavailable or too small.

In the debug build, **Copy App Check debug token** retrieves the existing SDK token from this extension's local storage and copies it without generating a different token. The panel identifies the configured project and web app and links to that app's registration settings. In **Manage debug tokens**, choose **Add debug token**, enter a descriptive name, paste the copied token, and save. The Firebase list contains registered tokens; it does not automatically display an unregistered token generated by the extension. If clipboard access fails, the panel shows a manual-copy input. **Check AI connection** requests a fresh token exchange after registration and distinguishes network/storage errors from verification failures. The read-only token lookup is checked against the pinned SDK storage format by a compatibility test.

Custom dropdown handling follows dynamically linked or portalled popup menus and waits for options to appear. Controls are activated with pointer/mouse-down and mouse-up events before click; this supports widgets that do not select on click alone. Custom radio groups with hidden backing inputs are scanned as a single question, and accessible/external option labels are retained. Verification checks selected/checked state instead of counting a click as a successful answer.

Use **Analyze answers again** to explicitly start another batch after enabling cloud AI, changing context or saving profile facts. It reloads your profile and keeps manual edits fixed. **Scan and analyze again** preserves edits for matching stable questions on the same application and resets approvals. Different applications start fresh. Newly revealed or subsequent application steps need another scan. Resume tailoring is available through Resume studio; cover-letter tailoring remains deferred. Saved defaults and application-specific resume choices use the existing attachment handler.

## Checks

```sh
npm run typecheck
npm run build
```

The scanner supports accessible native controls and Ashby question containers, Yes/No button choices and location autocomplete. Greenhouse hosted forms are also recognized. This does not guarantee every custom widget is supported. Embedded ATS frames require their own site access. Saved resume PDFs can be attached to a detected native resume file control; other uploads need manual handling. A semantic AI match does not guarantee that an ATS widget will accept the answer; check any fill failure in the panel and on the page.

For cloud AI, register the web app with Firebase App Check and configure its reCAPTCHA v3 site key as `VITE_FIREBASE_APPCHECK_SITE_KEY`. For local development only, set `VITE_FIREBASE_APPCHECK_DEBUG=true`, run the extension, and register the generated debug token in Firebase App Check. Never ship the debug setting or token.

To reuse a registration across unpacked reinstalls, set `VITE_FIREBASE_APPCHECK_DEBUG_TOKEN` in ignored `.env.local` to one registered token. Debug builds pass that string to Firebase before App Check initializes and the copy button returns that configured token. With this setting blank, Firebase uses its browser-stored token as before. Keep the resulting debug bundle private: the token is embedded in the built extension. For ordinary updates, rebuild and click **Reload** on the existing extension in `chrome://extensions`, using the same `dist` directory. Reinstalling is unnecessary.

Unpacked extension development uses an App Check custom provider while debug mode is enabled. Firebase still exchanges the registered debug token with its App Check service; the custom provider prevents reCAPTCHA's remote script from loading inside the extension, where Manifest V3 blocks it. If the console reports a rejected debug token, register that extension's token under **Firebase Console → App Check → your web app → Manage debug tokens**, then reload. Keep the token private. Turning debug mode off for a public extension release requires an extension-compatible production attestation flow; direct reCAPTCHA initialization is for hosted web pages.


Run the automated unit tests with `npm test`.
