# ApplyAI

ApplyAI is a Chrome extension for reviewing resume details, tailoring documents, and filling job applications. The extension uses the [Flask API](backend/README.md), which runs the LangGraph workflows with OpenAI and uses Supabase for accounts, application history, and private files.

## Run the extension

1. Set up Supabase and the Flask API using the [backend instructions](backend/README.md).
2. Choose a build mode and copy its example file to the matching ignored env file:
   - Local Flask API: copy `.env.example` to `.env.localdev`, then run `npm run build:local`.
   - Production Vercel API: copy `.env.production.example` to `.env.production`, then run `npm run build:production` (or `npm run build`).
3. Both examples point the document editor to `http://localhost:8080`. Change `VITE_DOCUMENT_SERVICE_URL` if your Docker document service uses another origin. See the [Docker instructions](infra/onlyoffice/README.md).
4. Run `npm ci` before the first build. In Chrome, open `chrome://extensions`, enable Developer mode, and load the `dist` directory as an unpacked extension. Click **Reload** after each rebuild so Chrome uses that mode's API URL and permissions.
5. Open ApplyAI and sign in with your Supabase email and password. If email confirmation is enabled, confirm the email and then return to ApplyAI to sign in.

The build mode sets both the API URL in the extension and the matching host permission and Content Security Policy. Old entries on Chrome's Errors page can remain after a rebuild; clear them before checking errors from the newly loaded build. Keep OpenAI and Supabase secret keys in `backend/.env.local` or the Vercel project environment.

## Use ApplyAI

- In the dashboard, review your profile and standing answers. Import a PDF locally or opt in to AI extraction. Choose whether to upload the PDF when saving.
- Open a job application and click the ApplyAI toolbar icon. Grant access to the site when prompted. **Autofill** scans the form, uses saved facts, and asks the API for additional answers. Review the form and any outstanding questions before using the separate **Submit application** button.
- Use job chat to ask about the posting or revise a particular answer using the controls beside the question. Follow-up instructions use the backend workflow session and revision.
- Use the [resume and cover letter studio](RESUME_EDITOR.md) to review proposed edits, save versions, and attach a selected resume to the current application.

## Checks

Run `npm run typecheck`, `npm test`, and `npm run build`. Backend setup, routes, and smoke checks are described in the [backend guide](backend/README.md).
