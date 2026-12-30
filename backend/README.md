# ApplyAI backend

This Flask API uses Supabase Auth for email and password accounts, Postgres
for profiles, and Supabase Storage for private resume files. Controllers live
in `applyai_api/controllers` and call the Supabase data access code in
`applyai_api/db` directly.

## Local setup

1. In Supabase, enable the email and password provider. If confirm email is
   enabled, set the project's Site URL to the intended confirmation destination.
2. Apply the SQL migrations in `migrations/` in numeric order using the Supabase
   SQL Editor or your project's migration process.
3. Fill in `SUPABASE_URL` and `SUPABASE_PUBLISHABLE_KEY` in `backend/.env.local`.
   The legacy `anon` API key also works in the publishable key field.
   For AI workflows, also set `SUPABASE_SECRET_KEY`. Local drafts use Ollama (`qwen3.5:4b` by default); set `OPENAI_API_KEY` to offer OpenAI, and `OPENROUTER_API_KEY` to offer GLM 5.3 (`z-ai/glm-5.3:free` by default) on OpenRouter.
   Keep both keys on the backend. Existing installations should apply
   migrations `004` through `015` in order after the original migrations.
   Migration `012` adds the private editor drafts for the Docker document
   service. Apply it before you start that service.
   Migration `013` adds submitted question and answer snapshots and the names
   of the resume and cover letter versions used.
   Migration `014` adds normalized resumes and ordered resume section rows.
   Migration `015` links each normalized resume to its document library version.
   Set `LATEX_BIN` to the full path of `pdflatex` or `tectonic` when it is not
   on `PATH`. `LATEX_TIMEOUT_MS` sets the resume PDF compile timeout in
   milliseconds and defaults to 30000.
   `ALLOWED_ORIGINS` is optional. Set it to a comma-separated list of exact
   client origins when connecting a browser client.
4. Run from the repository root in PowerShell:

   ```powershell
   Set-Location backend
   py -3.12 -m venv .venv
   .\.venv\Scripts\python.exe -m pip install -r requirements.txt
   .\.venv\Scripts\python.exe -m flask --app app run
   ```

The server listens on `http://127.0.0.1:5000`. Set the same variables in Vercel
project settings when deploying and select `backend` as the project root.

## Endpoints

| Method | Path | Body or query | Result |
| --- | --- | --- | --- |
| GET | `/health` | | Flask health response |
| POST | `/api/auth/signup` | `email`, `password` | New session or pending email confirmation |
| POST | `/api/auth/login` | `email`, `password` | User and session tokens |
| POST | `/api/auth/refresh` | `refresh_token` | New session tokens |
| POST | `/api/auth/logout` | | End the current session |
| GET | `/api/auth/me` | | Signed-in account identity |
| GET | `/api/users/me` | | Saved user profile |
| PATCH | `/api/users/me` | JSON object containing profile fields | Updated profile |
| POST | `/api/files/upload-url` | `filename` | New file ID, signed URL, and content type |
| GET | `/api/files` | Optional `limit` and `offset` | Resume files and next offset |
| GET | `/api/files/<id>/download-url` | | Download URL valid for 60 seconds |
| DELETE | `/api/files/<id>` | | File removed |

Send JSON request bodies as `application/json`. Except for health, signup,
login, and refresh, send the Supabase access token as
`Authorization: Bearer <access_token>`. Replace the stored tokens after refresh.
After logout, discard both tokens locally. Supabase revokes the refresh token,
and an issued access token expires on its original schedule.

Profiles use the Supabase user ID. The first profile update creates the row and
later updates merge top-level fields. Send the complete value when replacing a
nested object or array. The profile JSON can carry existing fields such as
`fullName`, `phone`, `skills`, and `workExperience`.

### Resume files

Request an upload URL with a PDF or DOCX filename. Then send a `PUT` request
directly to the returned `upload_url` with the raw file as its body and the
returned `content_type` as its `Content-Type`. The private bucket limits files
to 10 MiB. After the upload succeeds, the file appears in the listing. For a
download, request a fresh signed URL and fetch the file directly from Supabase.


## AI workflows

All routes below require a Supabase access token. The first generation returns
`session_id`, `revision`, `result`, and recent `messages`. The first request
can include client-generated UUIDs for `session_id` and `request_id`. Reuse
both for a network retry. A completed request can be replayed while it is the
session's most recent result. For a new generation, use a new request ID.

| Method | Path | Purpose |
| --- | --- | --- |
| POST | `/api/resumes/extract` | Extract verified candidates from an owned `file_id` or pasted `text`. |
| POST | `/api/resumes/tailor` | Lightly edit an existing resume for a `job` and optional `instruction`. Send `format: "latex"` with `resume_tex`, or `format: "docx"` with `paragraphs` or a DOCX `file_id`. |
| POST | `/api/resumes/build` | Build a full tailored resume for a `job`. Send `name`, optional `instruction`, and one source: stored `resume_id`, `document_version_id`, resume `text` with optional `format`, or an owned PDF or DOCX `file_id`. Returns the tailored shared-schema `resume`, fixed-template `latex`, `pdf_base64`, and `base_resume_id`. |
| POST | `/api/resumes` | Save a confirmed shared-schema `document` for a `name`, with optional `parent_id`, `document_version_id`, and owned `pdf_file_id`. |
| POST | `/api/cover-letters/draft` | Create or revise a cover letter for a `job`. |
| POST | `/api/applications/extract` | Interpret job text and labels for captured form controls. |
| POST | `/api/applications/chat` | Start a chat about a job before scanning the application. |
| POST | `/api/applications/analyze` | Analyze a scan with `job`, `questions`, and optional approved answers. |
| GET, DELETE | `/api/workflow-sessions/<id>` | Reopen or discard the temporary session. |
| POST | `/api/workflow-sessions/<id>/messages` | Send an instruction to the same workflow. |
| POST | `/api/workflow-sessions/<id>/undo` | Restore the previous draft using `expected_revision`. |
| GET, DELETE | `/api/applications/plans/<id>` | Reopen or discard the application plan. |
| POST | `/api/applications/plans/<id>/questions/<field_id>/answer` | Revise an individual answer. |
| PATCH | `/api/applications/plans/<id>/questions/<field_id>` | Save a manual edit, approval, and optional job-scoped answer memory. |
| POST | `/api/applications/plans/<id>/chat` | Ask about the job using the session context. |
| GET, POST | `/api/applications` | List or create application history with optional submitted details. |
| PATCH, DELETE | `/api/applications/<id>` | Update status and optional submitted details or remove an entry. |
| GET, POST | `/api/document-versions` | List a library or save a named version from a draft session. |
| POST, PATCH | `/api/document-versions/resume-files[/<id>]` | Save or replace a reviewed PDF resume version. |
| GET, DELETE | `/api/document-versions/<id>` | Reopen or remove a saved version. |
| POST | `/api/document-versions/<id>/default` | Choose the default for that document kind. |

A job object contains `company`, `role`, `description`, and optional `url`.
A document request can supply a text `template` as reference, an owned DOCX
`file_id`, or explicitly editable `paragraphs` with `id`, `text`, and
`editable`. Add an owned `resume_file_id` to include its full extracted text in cover letter requests or DOCX resume requests. Pass `draft_revision` when using an external editor snapshot.
Resume requests edit the resume that is already open. LaTeX requests send
`resume_tex` and return only small text replacements applied to that source.
DOCX requests return only changed paragraphs as `{id, before, after}` and
their source revision. The server sends only the current resume and job to the
model. It does not send the full profile and does not build a resume from
scratch. The editor applies the patch only to a matching revision and renders
PDF or DOCX in the separate document integration. Keep the original snapshot
until applying the latest proposal. A follow-up patch is cumulative against
that snapshot.

### Full resume build

`POST /api/resumes/build` uses the stored normalized resume JSON. If the open
resume has no stored JSON yet, the API runs the built-in parser once and saves
the parsed base resume in `resumes` and `resume_sections`, linked to the
`document_version_id`. A saved `resume_id` or a linked version is reused on
later builds without parsing again.

The API sends the full job object and the full resume JSON to the selected AI
model with `resume_full.txt`. The model must return a complete resume in the
shared parser/builder schema. The API checks it with the same shared rules and
retries once only if the output is invalid. It then uses the built-in builder
in `applyai_api/resume_services.py` to render the fixed-template LaTeX and
compile the PDF. PDF builds need `pdflatex` or `tectonic` on `PATH`, or
`LATEX_BIN` set. The response contains the tailored JSON, LaTeX source, and
base64 PDF. It does not save a new resume. When a request sends both
`document_version_id` and `text`, and the saved LaTeX source differs from
`text`, the API returns `409` instead of using stale stored JSON.

The editor calls `POST /api/resumes` only after the user chooses Save new
version or Use for this application. That route validates the sections with
the shared schema and writes the new normalized resume row, its ordered
section rows, and the optional PDF hash. It does not run the parser or builder.

Each application question needs an `id`, `label`, and `kind`. Supported kinds
are `text`, `email`, `phone`, `number`, `date`, `choice`, `multi_choice`,
and `file`. Optional fields include `description`, `section`, `options`,
`required`, `sensitive`, `current_value`, and `max_length`.

A follow-up can send just the current revision and an instruction:

```json
{
  "expected_revision": 1,
  "instruction": "Make the opening more direct.",
  "paragraph_id": "opening"
}
```

Target a single form field with `field_id` on the session endpoint, or use
the question route. Application turns read the latest reviewed profile and
apply its current sharing settings before generation. Generation results are proposals. Saving a version
requires its `session_id`, `expected_revision`, a `name`, and optionally
owned `pdf_file_id` or `docx_file_id` attachments.

### Prompt references and usage

The repository includes generic writing rules and layouts. Put the complete
personal source prompts in ignored `private-prompts/resume.txt` and
`private-prompts/cover_letter.txt` next to this README, or configure the
multiline `RESUME_REFERENCE_PROMPT` and `COVER_LETTER_REFERENCE_PROMPT` variables
on Vercel. In the model request, these references follow the stable writing
rules. Supabase owns the session, and the selected AI provider receives the
current task context on each call. Draft sessions expire after seven days. Starting a workflow
clears the signed-in user’s expired drafts. Saved document versions and
application history are separate. Review the result before use.

With the default OpenAI model (GPT-6 Luna), the backend marks the stable input
as a cacheable prefix and leaves the changing instruction and draft outside
that boundary. Provider cache hits still depend on prefix length and reuse.

The backend reserves usage for each OpenAI call and records input, output,
cache hits, and cache writes when available. Two optional app controls,
`OPENAI_DAILY_REQUEST_LIMIT` and `OPENAI_DAILY_TOKEN_LIMIT`, can cap each
user's daily calls and tokens. Both default to `0`, which means no app limit;
set positive values to enable a cap. Existing deployments must set both
variables to `0` or remove them in the hosting environment, such as the
Vercel project settings. If a billable call times out, its usage
reservation remains and the prior draft stays available. To try again after
reviewing that outcome, use a fresh request ID. OpenAI still applies its own
account limits and bills the context and output it processes. Local Ollama
calls have no API charge and do not use the usage table. OpenRouter calls also
skip the usage table; OpenRouter applies its own rate limits, and the free GLM
5.3 model is rate-limited. `OPENROUTER_REASONING_EFFORT` (default `low`) and
`OPENROUTER_TIMEOUT` (default `300` seconds) control that provider. To use
free OpenRouter models, enable the free-endpoint training and prompt-publication
toggles at `openrouter.ai/settings/privacy`; free endpoints can train on or
publish prompts. The shared free provider can also return temporary 429
rate-limit errors; retry later or use a paid model.
