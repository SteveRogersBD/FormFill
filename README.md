# ApplyAI

ApplyAI is a Chrome extension for reviewing resume details, tailoring documents, and filling job applications. The extension uses the [Flask API](backend/README.md), which runs the LangGraph workflows with OpenAI and uses Supabase for accounts, application history, and private files.

## Run the extension

1. Set up Supabase and the Flask API using the [backend instructions](backend/README.md).
2. Copy `.env.example` to `.env.local` at the repository root and set `VITE_API_URL` to the API origin. For local Flask, use `http://127.0.0.1:5000`. For a Vercel deployment, use its HTTPS production URL.
3. Set `VITE_DOCUMENT_SERVICE_URL` to the Docker document service origin if you want the DOCX editor and LaTeX preview. See the [Docker instructions](infra/onlyoffice/README.md).
4. Run `npm ci` and `npm run build`. In Chrome, open `chrome://extensions`, enable Developer mode, and load the `dist` directory as an unpacked extension. Click **Reload** after rebuilding.
5. Open ApplyAI and sign in with your Supabase email and password. If email confirmation is enabled, confirm the email and then return to ApplyAI to sign in.

The extension build contains the service URLs. Keep OpenAI and Supabase secret keys in `backend/.env.local` or the Vercel project environment.

## Use ApplyAI

- In the dashboard, review your profile and standing answers. Import a PDF locally or opt in to AI extraction. Choose whether to upload the PDF when saving.
- Open a job application and click the ApplyAI toolbar icon. Grant access to the site when prompted. **Autofill** scans the form, uses saved facts, and asks the API for additional answers. Review the form and any outstanding questions before using the separate **Submit application** button.
- Use job chat to ask about the posting or revise a particular answer using the controls beside the question. Follow-up instructions use the backend workflow session and revision.
- Use the [resume and cover letter studio](RESUME_EDITOR.md) to review proposed edits, save versions, and attach a selected resume to the current application.

## Checks

Run `npm run typecheck`, `npm test`, and `npm run build`. Backend setup, routes, and smoke checks are described in the [backend guide](backend/README.md).
