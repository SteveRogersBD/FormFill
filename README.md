# ApplyAI

ApplyAI is a Chrome extension that helps job seekers reuse reviewed profile details, prepare tailored documents, and fill supported job application forms. It proposes answers for the applicant to review. The applicant controls what to edit and submit.

## Tech stack

| Area | Technology |
| --- | --- |
| Browser extension | Chrome Manifest V3, TypeScript, React, Vite |
| API | Python, Flask |
| AI workflows | LangGraph with the OpenAI Responses API, OpenRouter, and local Ollama models |
| Accounts and data | Supabase Auth, Postgres, private Supabase Storage |
| Resume and cover letter editing | ONLYOFFICE, a Node.js document service, and an isolated TeX Live worker in Docker |

## Features

- Review and edit a reusable profile, resume files, and common answers.
- Scan supported job application forms in Chrome and fill fields with reviewed profile facts.
- Read JobRight job pages, save the job on this computer, and open the employer application in a new tab from the panel.
- Draft answers for questions that need job context, then review or edit each suggestion.
- Tailor resumes and cover letters, keep versions, and attach a selected resume to an application.
- Track application history and revise drafts through a saved workflow session.
- Keep final submission under the applicant’s control. ApplyAI does not submit a form automatically.

## Requirements

- Google Chrome desktop with support for Manifest V3 and Side Panel extensions.
- Node.js 24.12 or newer and npm.
- Python 3.12.
- A Supabase project with email and password sign-in enabled.
- Ollama with the local `qwen3.5:4b` model for free local drafts, an OpenAI API key for cheap cloud drafts, or an OpenRouter API key for GLM 5.3 cloud drafts.
- Docker Desktop with Linux containers and at least 8 GB available to Docker if you want the ONLYOFFICE document studio. The basic profile and form workflow can run without this optional service.

## Run locally

### 1. Set up Supabase

Create a Supabase project and enable the email and password provider under Authentication. Apply every SQL file in `backend/migrations/` in numeric order, from `001_profiles.sql` through `015_resume_document_versions.sql`, using the Supabase SQL Editor or your migration process. These migrations create the profile, file storage, workflow, application history, document, and normalized resume tables.

If email confirmation is enabled, follow the confirmation email before signing in to the extension.

### 2. Build and load the Chrome extension

Run these commands from the repository root. They install JavaScript packages, create a local build configuration, and produce the unpacked extension in `dist/`.

**Windows PowerShell:**

```powershell
npm ci
Copy-Item .env.example .env.localdev
# Edit .env.localdev. Keep VITE_API_URL at http://127.0.0.1:5000 for local Flask.
# Keep VITE_DOCUMENT_SERVICE_URL at http://localhost:8080 only if you start the optional Docker service.
# Otherwise set VITE_DOCUMENT_SERVICE_URL= before building.
npm run build:local
```

**macOS or Linux:**

```bash
npm ci
cp .env.example .env.localdev
# Edit .env.localdev with the same values described above.
# Otherwise set VITE_DOCUMENT_SERVICE_URL= before building.
npm run build:local
```

In Chrome, open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked**, and select this project’s `dist` folder. Copy the extension ID shown on that page. After rebuilding, use **Reload** on the extension card so Chrome loads the new build.

### 3. Configure and start the Flask API

In a second terminal, create the Python environment from the `backend` folder, copy the example configuration, fill in your project values, and start Flask.

**Windows PowerShell:**

```powershell
cd backend
py -3.12 -m venv .venv
.\.venv\Scripts\Activate.ps1
Copy-Item .env.example .env.local
# Edit .env.local before starting Flask.
python -m pip install -r requirements.txt
python -m flask --app app run --host 127.0.0.1 --port 5000
```

Check `http://127.0.0.1:5000/health` for `{"ok":true}` before signing in.

**macOS or Linux:**

```bash
cd backend
python3.12 -m venv .venv
source .venv/bin/activate
cp .env.example .env.local
# Edit .env.local before starting Flask.
python -m pip install -r requirements.txt
python -m flask --app app run --host 127.0.0.1 --port 5000
```

Set these values in `backend/.env.local`:

- `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` from your Supabase project.
- `SUPABASE_SECRET_KEY` for server-side file and workflow operations. Keep this key on the backend.
- `OPENAI_API_KEY` is optional for cheap cloud drafting with `gpt-6-luna`. Add it to show OpenAI in the AI model picker.
- `OPENROUTER_API_KEY` is optional for GLM 5.3 cloud drafting. Add it to show `z-ai/glm-5.3:free` (OpenRouter's rate-limited free model) in the picker, then restart Flask. Set `OPENROUTER_MODEL=z-ai/glm-5.3` to use the paid model with credits.
- `OLLAMA_MODEL` selects the local model (default `qwen3.5:4b`). Start Ollama before using local AI features. The local model is free, but large application forms can take a few minutes. Pick `gpt-6-luna` in the model picker before **Autofill** if you want faster form filling. The app sets no daily OpenAI limit by default; OpenAI account limits still apply.
- `ALLOWED_ORIGINS` to the exact extension origin, in this format: `chrome-extension://YOUR_EXTENSION_ID`. Replace `YOUR_EXTENSION_ID` with the ID from `chrome://extensions`, then restart Flask.
- `RESUME_PARSER_URL` and `RESUME_BUILDER_URL` for the two resume services. The defaults are `http://127.0.0.1:8091` and `http://127.0.0.1:8092`. Set public HTTPS URLs when the API is deployed. `RESUME_SERVICE_TIMEOUT` defaults to 180 seconds.

Local calls use a 64K context (`OLLAMA_NUM_CTX=65536`) and a 600 second timeout by default. OpenRouter calls use low reasoning effort and a 300 second timeout by default. The free GLM 5.3 model has OpenRouter rate limits: 20 requests per minute and 50 or 1,000 requests per day, based on your credit balance. It also uses a shared free provider pool, which can return a temporary rate-limit error. Retry later, or use the paid model. The optional cloud models, daily usage limits, and reference prompt settings are documented in `backend/.env.example`. Never put Supabase secret, OpenAI, or OpenRouter keys in a `VITE_*` variable or in the extension build.

To use OpenRouter free models, enable **"Free endpoints that may train on request data"** and **"Free endpoints that may publish prompts"** at `openrouter.ai/settings/privacy`. Free endpoints usually train on or publish prompts, so do not send sensitive resume or job data to the free model unless you accept that. The paid GLM 5.3 model does not depend on the free-endpoint toggles.

Open the ApplyAI extension, create an account, review your profile, then open a job application and use the ApplyAI toolbar button. Grant site access when Chrome asks. Review filled fields and suggestions before submitting on the job site.

### 4. Optional: run the document studio

The resume and cover letter studio can use a local ONLYOFFICE and document service stack. Apply migration `012_office_sessions.sql` first if you have not already applied all migrations. Make sure `backend/.env.local` contains `SUPABASE_URL` and `SUPABASE_SECRET_KEY`. Keep `VITE_DOCUMENT_SERVICE_URL=http://localhost:8080` in `.env.localdev`, then, from the repository root, run:

```bash
docker compose -f infra/onlyoffice/compose.local.yaml up --build
```

The first start downloads and initializes the document server. When it is ready, `http://localhost:8080/api/health` should return a ready status. Rebuild the extension after changing `.env.localdev`. Stop the service with:

```bash
docker compose -f infra/onlyoffice/compose.local.yaml down
```

If you do not want to run Docker, clear `VITE_DOCUMENT_SERVICE_URL` in `.env.localdev` and rebuild. This leaves the optional ONLYOFFICE features disabled and uses the extension’s local resume editor. See [`infra/onlyoffice/README.md`](infra/onlyoffice/README.md) for hosted deployment instructions.

### 5. Run the resume parser and builder services

These two local services share `shared/resume-sections.schema.json`. The parser turns a PDF, DOCX, LaTeX, or text resume into section JSON. The builder fills the fixed LaTeX resume template from that JSON and returns a PDF. They do not write to the database.

In the LaTeX resume editor, **Tailor resume** uses these services. The DOCX editor and the legacy fallback keep their existing light-edit action. The API loads the stored resume JSON, or runs the parser once to create it. It sends the full job description and the full resume JSON to the selected AI model. The model returns a complete resume in the shared schema. The API checks the answer and retries once only if it is invalid. The builder renders the LaTeX and compiles the PDF. The editor preview and its Download PDF, Save new version, and Use for this application controls use that PDF. The new resume JSON and PDF are saved only after you choose Save new version or Use for this application.

Start the parser from the repository root:

```bash
python -m pip install -r resume-parser/requirements.txt
python resume-parser/app.py
```

The parser listens on `http://127.0.0.1:8091` by default and reads `backend/.env.local` when present. Send `X-ApplyAI-Model: openai:gpt-6-luna` to use GPT-6 Luna, or leave it blank to use local Ollama.

Start the builder in another terminal:

```bash
cd resume-builder
npm ci
npm start
```

The builder listens on `http://127.0.0.1:8092` by default. It needs `pdflatex` or `tectonic` on `PATH`, or set `LATEX_BIN` to the compiler path in `resume-builder/.env`.

Both services must be running before you use **Tailor resume**. Check them at `http://127.0.0.1:8091/health` and `http://127.0.0.1:8092/health`. The builder health check returns an error when no LaTeX compiler is available.

Check both services with `backend/resume.tex`:

```bash
backend/.venv/Scripts/python.exe scripts/check_resume_pipeline.py --input backend/resume.tex --model openai:gpt-6-luna
```

## JobRight job flow

Open a JobRight job page (for example `https://jobright.ai/jobs/info/<id>`), then open the ApplyAI side panel. ApplyAI reads the job and saves it on this computer, up to 10 jobs. Click **Apply to this job** to press JobRight’s own Apply button and open the employer page in a new tab. ApplyAI follows that tab and uses the saved JobRight job text with **Autofill**. Applying does not start until you press Autofill. Chrome asks once for the optional `tabs` permission on the first Apply click so ApplyAI can find the new tab. Saved jobs and their per-tab choices are removed when you sign out.

## Production build

Copy `.env.production.example` to `.env.production`, then set `VITE_API_URL` to your deployed Flask API and `VITE_DOCUMENT_SERVICE_URL` to your deployed HTTPS document service, or clear it to disable that service. Set `ALLOWED_ORIGINS` in the API environment to the exact production extension origin. Build with:

```bash
npm run build:production
```

The equivalent shortcut is `npm run build`. Deploy the Flask API with `backend` as the Vercel project root. Configure its secrets in Vercel’s environment settings. See [`backend/README.md`](backend/README.md) for API, deployment, and migration details.

## Developer commands

Run from the repository root:

```bash
npm run typecheck
npm test
npm run build:local
```

Use `npm run build:local` for the local Flask API. It fails if the resolved `VITE_API_URL` is not an HTTP loopback address. `npm run build` and `npm run build:production` build for the deployed API instead, so they must not be used with local Flask.

The document service also provides `npm ci` and `npm run check` from `document-service/`.

## Configuration and data safety

The archive includes example environment files only. Copy an example to the local filename named above and add your own credentials. Do not share `.env.local`, `.env.production`, service account keys, or real API secrets. The extension sends requests to the configured API; OpenAI or OpenRouter (when used) and Supabase secret keys remain on the backend.
