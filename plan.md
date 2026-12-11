# ApplyAI backend agent plan

**Status:** Proposed for review. The first release covers three Python LangGraph workflows in the existing Flask backend. Each draft or revision uses one generation call with the context for that task. RAG, embeddings, and fine-tuning are outside the first release. The backend returns data the extension can display when it is connected in a later phase.

## Architecture

```mermaid
flowchart LR
    Client["Chrome extension, connected later"] -->|"Supabase access token + request"| Flask["Flask API on Vercel"]
    Flask --> Resume["Resume graph"]
    Flask --> Letter["Cover letter graph"]
    Flask --> Application["Application graph"]
    Resume --> Context["Shared evidence and validation"]
    Letter --> Context
    Application --> Context
    Context --> Supabase["Supabase Auth, Postgres, private Storage"]
    Context --> OpenAI["OpenAI Responses API"]
    Resume -. "document operations" .-> Docker["Docker document service"]
    Letter -. "document operations" .-> Docker
```

- **Flask** authenticates with the existing Supabase bearer-token flow, validates the input, invokes the right graph, and returns a typed result. Keep one controller file per workflow alongside the current auth, user, and file controllers. Controllers call graphs and the data access modules directly.
- **Python LangGraph** runs three bounded `StateGraph` workflows. Resume and cover letter use a linear generation path for each action. The application graph branches between batch and single-question work. Use Pydantic schemas at the API and model boundaries, and compile the graphs once per Flask process. [LangGraph Graph API](https://docs.langchain.com/oss/python/langgraph/graph-api)
- **OpenAI** provides every model call. One shared Python client uses the Responses API with Structured Outputs. Keep `OPENAI_API_KEY` in the ignored `backend/.env.local` for local runs and in Vercel environment variables when deployed. The server selects the model, token limits, and deadlines. [Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs) · [Flask on Vercel](https://vercel.com/docs/frameworks/backend/flask)
- **Supabase** holds identities, profile facts, preferences, documents and versions, application history, approved answer mappings, and usage records. Keep owner-based row-level security and private buckets. Use signed URLs for file transfer.
- **Docker** runs the document service and ONLYOFFICE, including editor sessions, DOCX text snapshots and patches, and PDF export. Keep LaTeX compilation on the document side where that feature is used. Flask exchanges document IDs, revision IDs, text, and proposals with the document service through authenticated interfaces. The existing document service uses Firebase today, so moving its auth and storage to Supabase is a separate integration step required for editor parity. Develop and call the three backend endpoints independently before wiring the extension to them.

## What changes in the backend

| Area | Proposed change |
| --- | --- |
| `backend/applyai_api/controllers/` | Register separate `resume.py`, `cover_letter.py`, and `applications.py` blueprints. Reuse shared request parsing and authentication. |
| `backend/applyai_api/graphs/` | Add one graph module per workflow. Add shared evidence lookup, output validation, and OpenAI helpers where the graphs use the same logic. |
| `backend/applyai_api/db/` and SQL migrations | Keep the current profile JSON and resume upload endpoints compatible. Add repositories and migrations for the records below. |
| `backend/requirements.txt` and environment | Add Python LangGraph, OpenAI, Pydantic, and the PDF/DOCX text parsing dependencies needed by the resume graph. Document model and usage settings in `.env.example`. |
| Existing behavior to port | Use the [profile schema](src/profile.ts), [application planner](src/plannerGraph.ts), [application extraction](src/applicationExtraction.ts), [question revision](src/questionChat.ts), and [editor guide](RESUME_EDITOR.md) as references. Reuse compatible deterministic rules from the [older Python resolver](server/app/resolve.py). |

### Data to keep

- **Account and profile.** Keep Supabase Auth identity and the existing `profiles.data` payload. Preserve contact information, education, experience, skills, projects, achievements, and target role. Store preferred name as a separate optional fact. Keep standing answers and demographic sharing preferences with explicit handling for sensitive fields.
- **Documents and versions.** Store file references and metadata in Postgres, including document type, name, current revision, job context, template/default selection, and timestamps. Keep private originals and exports in Supabase Storage. Resume and cover letter versions have separate defaults, and drafts remain separate from approved versions and profile facts.
- **Applications and working plans.** Preserve saved job URL, company, role, and status history, including in progress, submitted, interview, rejected, and offer. Keep plan state temporary and scoped to the owner, with an expiry and discard operation. Save explicit history separately.
- **Evidence and approved answers.** Give each fact a stable ID, source reference, and revision. Keep approved question mappings, whether they apply generally or only to a specific company or job, and the fact revision they reference.
- **Workflow sessions.** Store the owner, workflow and target, original context snapshot or immutable revision references, current draft, recent messages, and revision in Supabase. Scope sessions to the owner and allow them to expire or be discarded separately from saved documents and application history.
- **Existing records.** Map exported Firebase user IDs to verified Supabase accounts before importing profiles, preferences, applications, and files. Verify counts, ownership, defaults, and that saved files reopen. Existing Firebase data is a separate migration dependency. Recovery and export depend on which records and objects are still available.

## Agent 1 — Resume

**Graph flow.** Load the selected file, template, or draft → extract text and collect context → make one OpenAI generation call for the requested action → validate → return a proposal.

- **Import and extract.** Read all text from an owned PDF or DOCX. Return structured candidate profile facts with source references and missing fields. Preserve the original file and let the user correct facts before saving them. For a scanned PDF with no usable text, return a clear response that asks for selectable text or manual entry. For an input above the supported size, report the limit and ask for a smaller file so extraction stays complete.
- **Tailor and generate.** Use the full job description, the actual content and structure of the selected draft or template, reviewed profile evidence, and any instruction. For DOCX, return proposed edits keyed to paragraph IDs with the source revision. The document service applies approved edits after checking the revision, preserving formatting and allowing undo. For LaTeX, return structured text for the template's editable fields. The backend renders it into the selected LaTeX template with escaped values, then returns the resulting source for compile and preview.
- **Save and export.** Keep named versions, default resume selection, PDF and DOCX exports, and choosing an attachment for the current job. Saving a resume version and updating the profile remain separate user actions.

## Agent 2 — Cover letter

**Graph flow.** Load the job description, selected template or draft, and reviewed profile → make one OpenAI generation call → validate → return a draft or proposed edits.

- Generate a first draft from the saved template or starter, or revise the current draft using an instruction. Include relevant experience and projects for the role with source references for factual claims.
- Use the current revision and stable paragraph IDs for DOCX edits. Keep AI proposals reviewable before applying them. Preserve template uploads, starting a new letter from a template, separate version history, and PDF/DOCX downloads through the document service.
- Keep drafting independent from job form filling. The user chooses the final letter and where to use it.

### How both generation prompts use templates

Keep the original template for rendering. For the first draft, send the full approved writing prompt and the selected template text or LaTeX, the full job description, the eligible reviewed profile and project context, and the user's instruction. Use the same template revision throughout the session. Treat examples and uploaded content as reference data. The backend defines which fields OpenAI may edit.

- **Resume.** Include the full LaTeX reference and the rules for Education, Skills, Experience, Projects, and Achievements. Generate editable text and supporting source IDs, then render the result into the original template. The renderer owns layout, trusted links, and the contact block. Check the compiled page count.
- **Cover letter.** Include the full style guide and sample with the first draft to show the desired tone and length. Generate the opening hook, technical evidence, company fit, and closing. The renderer inserts the greeting, signature, and trusted links.

Require structured output with one result per requested slot and supporting fact IDs where applicable. Before showing the proposal, check for missing, duplicate, or unknown slot IDs, enforce required slots and template-specific length limits, and flag claims without supporting evidence. Check the source revision again on apply. The backend or document service fills only approved slots in the original template, which preserves its layout and styles. The rendered preview is where the user checks wrapping and page count.

## Agent 3 — Application

**Graph flow.** Validate the scan → preserve existing or edited answers and resolve confirmed facts → send the complete eligible context and pending questions in one generation call → validate and merge results → return a plan for review.

1. **Accept the extension's scan.** Include stable question IDs, labels, help text, sections, options, field types, required state, existing values, and job context. Keep answer IDs tied to visible controls. Treat page text as data. Carry unclear labels into the batch with their existing context and flag ambiguous results for review.
2. **Resolve questions by meaning.** Use confirmed aliases and approved mappings first. OpenAI can propose a fact ID for less familiar labels using the full eligible profile. For “contact number,” copy the verified phone value once mapped. For “preferred name,” require a saved preferred name or an explicit approved mapping. Otherwise return `needs_input`.
3. **Default to one answer-generation request for the batch.** Send pending questions with the complete eligible profile and job context in one OpenAI call. Fully resolved forms can return without a generation call.
4. **Support one question on demand.** Reuse the same graph with a single field ID and optional instruction. Load the latest approved facts and that question's relevant context. Retry, revise, or ask for help on just that question. Update only its result and preserve other answers, manual edits, and approvals. Keep per-question undo by retaining the previous draft value in the working plan. If separate calls for every question are useful later, add bounded fan-out as an explicit mode.
5. **Validate every answer.** Require the field ID, status, supporting fact IDs where applicable, and a value or reason. Check choices and field constraints against the scan. For exact facts, copy the validated source value server-side. Flag unsupported claims, missing facts, or stale results for review. Keep file uploads and sensitive answers behind their existing user controls.
6. **Leave browser actions to the extension.** Keep full and partial fill, live field rechecks, and rescans for newly revealed fields. The existing extension also supports a separate user-triggered submit action where the browser can validate the form and identify its final submit button. The backend supplies answers and tracks history. Mark an application submitted after confirmation from the site or user. [Current fill and submit behavior](README.md#3-try-the-prototype) · [Browser submit code](src/content.ts)

Keep the existing job-context chat as an action within the application graph. It answers questions about the role using the job description, relevant profile facts, and the recent conversation. Its response leaves the form plan as it was until the user explicitly applies a draft answer.

## Follow-up messages

1. **Start.** The workflow endpoint loads the full approved context, makes the first call, and returns the session ID, revision, and structured draft or answer plan.
2. **Follow up.** The client sends the session ID, expected revision, and new instruction. Application follow-ups can name a single question. Flask loads the saved context, the current draft, and recent instructions and replies. It sends those with the new instruction to OpenAI. For example, “Rewrite the opening and keep the second paragraph” uses the current cover letter and preserves text outside the requested edit.
3. **Save.** Validate the result and advance the revision only if the request still targets the current version. Return the revised draft or selected answer. Retain only the context needed by the active workflow in later requests. Keep prior draft versions available for review or undo where required.

Supabase is the source of conversation state, so the workflows can use `store=false` and resume across Vercel instances. OpenAI can also chain requests with `previous_response_id`, but it still bills the previous inputs in the chain. Limit context growth by reusing the current draft and applicable earlier instructions. Keep stable prompt content first to make eligible cache hits possible. [OpenAI conversation state](https://developers.openai.com/api/docs/guides/conversation-state) · [OpenAI prompt caching](https://developers.openai.com/api/docs/guides/prompt-caching)

## Proposed API

All agent endpoints require a Supabase access token. AI endpoints return structured proposals and can be called independently of the extension.

| Endpoint | Purpose |
| --- | --- |
| `POST /api/resumes/extract` | Convert an owned resume file into candidate profile facts. |
| `POST /api/resumes/tailor` | Generate DOCX paragraph edits or LaTeX source for the selected job. |
| `POST /api/cover-letters/draft` | Generate or revise a letter from the selected template or draft. |
| `POST /api/applications/analyze` | Accept a scan and return one reviewable answer plan. |
| `POST /api/workflow-sessions/<id>/messages` | Revise an existing draft or answer plan with a new instruction and expected revision. |
| `GET /api/applications/plans/<id>` and `DELETE /api/applications/plans/<id>` | Reopen or discard an owned temporary plan. |
| `POST /api/applications/plans/<id>/questions/<field_id>/answer` | Generate or revise only the specified answer. |
| `PATCH /api/applications/plans/<id>/questions/<field_id>` | Save an edit or approval and optionally remember an approved mapping. |
| `POST /api/applications/plans/<id>/chat` | Ask about the job or fit using the current application context. |
| `GET/POST /api/applications` and `PATCH/DELETE /api/applications/<id>` | List, save, update, and delete application history. |

Document library and export operations continue through the existing file routes and the Docker document service integration. Document and answer results carry revision IDs so an old proposal cannot overwrite newer edits.

## Runtime and cost controls

- Run short graph invocations inside Flask requests on Vercel. Keep temporary plans and approved records in Supabase so reopening does not depend on the same process. Keep result status separate from API failure and preserve good answers if a question fails. [Vercel Function limits](https://vercel.com/docs/functions/limitations)
- Use request IDs and a persisted, atomic reservation for duplicate or concurrent generation requests. Check the signed-in user's configured token and request allowance before creating a billable call. Record usage by workflow, model, and call type. On a timeout with an unknown provider outcome, show the status and require an explicit retry. Set bounded input, output, deadlines, and retry behavior in the client.
- Apply the project's cloud sharing preferences before model calls. Keep raw prompts, private file URLs, and saved personal values out of app logs. Use `store=false` for Responses calls. OpenAI documents default abuse-monitoring retention separately. [OpenAI API data controls](https://developers.openai.com/api/docs/guides/your-data)
- Put the stable writing rules first in a developer message. Keep the selected template reference and original job context in the same order within a session. Add the draft and new instructions afterward. Use prompt caching when the prefix meets the selected model's minimum length and calls reuse it frequently. Track cache reads and writes separately from ordinary input and output tokens before choosing extended retention. [OpenAI prompt caching](https://developers.openai.com/api/docs/guides/prompt-caching)

## Build order and review checks

1. **Foundation.** Add the shared OpenAI client, typed API contracts, ownership rules, migrations, and usage accounting. Prepare an isolated Supabase schema and synthetic fixtures for local API checks.
2. **Resume and cover letter.** Implement the linear graphs with full prompts first. Check complete extraction, grounded claims, template compliance, and structured draft output. Follow up with a single change and verify that the graph uses the latest draft and earlier instructions.
3. **Application.** Deliver batch and single-question endpoints. Check “contact number,” missing preferred name, work versus personal email, exact choices, unsupported facts, preserved edits, and two simultaneous requests for the same plan.
4. **Backend readiness.** Verify ownership with two synthetic accounts, confirm usage limits stop excess calls, and exercise the APIs in a Vercel preview. Verify the Docker document service can complete the Supabase-backed edit and export round trip before relying on editor parity. Connect the extension in a later phase once the API contract has been reviewed.
