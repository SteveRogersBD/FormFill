# ApplyAI backend agent plan

**Status:** Proposed for review. This plan covers three Python LangGraph workflows in the existing Flask backend. Implementation starts after review.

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
    Context --> OpenAI["OpenAI generation and embeddings"]
    Resume -. "document operations" .-> Docker["Docker document service"]
    Letter -. "document operations" .-> Docker
```

- **Flask** authenticates with the existing Supabase bearer-token flow, validates the input, invokes the right graph, and returns a typed result. Keep one controller file per workflow alongside the current auth, user, and file controllers. Controllers call graphs and the data access modules directly.
- **Python LangGraph** runs three bounded `StateGraph` workflows. Resume and cover letter use a linear generation path for each action. The application graph branches between batch and single-question work. Use Pydantic schemas at the API and model boundaries, and compile the graphs once per Flask process. [LangGraph Graph API](https://docs.langchain.com/oss/python/langgraph/graph-api)
- **OpenAI** provides every model call, including embeddings. One shared Python client uses the Responses API with Structured Outputs. Keep `OPENAI_API_KEY` in the ignored `backend/.env.local` for local runs and in Vercel environment variables when deployed. The server selects the model, token limits, and deadlines. [Structured Outputs](https://developers.openai.com/api/docs/guides/structured-outputs) · [Flask on Vercel](https://vercel.com/docs/frameworks/backend/flask)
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
- **Evidence and approved answers.** Give each fact a stable ID, source reference, and revision. Keep approved question mappings, whether they apply generally or only to a specific company or job, and the fact revision they reference. Updating or deleting a source refreshes or removes derived search entries.
- **Existing records.** Map exported Firebase user IDs to verified Supabase accounts before importing profiles, preferences, applications, and files. Verify counts, ownership, defaults, and that saved files reopen. Existing Firebase data is a separate migration dependency. Recovery and export depend on which records and objects are still available.

## Agent 1 — Resume

**Graph flow.** Load the selected file, template, or draft → extract text and collect context → make one OpenAI generation call for the requested action → validate → return a proposal.

- **Import and extract.** Read all text from an owned PDF or DOCX. Return structured candidate profile facts with source references and missing fields. Preserve the original file and let the user correct facts before saving them. For a scanned PDF with no usable text, return a clear response that asks for selectable text or manual entry. For an input above the supported size, report the limit and ask for a smaller file so extraction stays complete.
- **Tailor and generate.** Use the full job description, the actual content and structure of the selected draft or template, reviewed profile evidence, and any instruction. For DOCX, return proposed edits keyed to paragraph IDs with the source revision. The document service applies approved edits after checking the revision, preserving formatting and allowing undo. For LaTeX, return structured text for the template's editable fields. The backend renders it into the selected LaTeX template with escaped values, then returns the resulting source for compile and preview.
- **Save and export.** Keep named versions, default resume selection, PDF and DOCX exports, and choosing an attachment for the current job. Saving a resume version and updating the profile remain separate user actions.

## Agent 2 — Cover letter

**Graph flow.** Load the job description and selected template or draft → retrieve relevant reviewed experience → make one OpenAI generation call → validate → return a draft or proposed edits.

- Generate a first draft from the saved template or starter, or revise the current draft using an instruction. Include relevant experience and projects for the role with source references for factual claims.
- Use the current revision and stable paragraph IDs for DOCX edits. Keep AI proposals reviewable before applying them. Preserve template uploads, starting a new letter from a template, separate version history, and PDF/DOCX downloads through the document service.
- Keep drafting independent from job form filling. The user chooses the final letter and where to use it.

### How both generation prompts use templates

Keep the original template for rendering. When setting up a template, create a compact, versioned description of its section order, editable fields, length limits, and writing rules. The graph loads the selected revision and sends that description, the job description, relevant verified profile facts, and the user's instruction. For a revision, include the current text and nearby context needed for the requested edits. Uploaded template content is data. Backend instructions define which parts OpenAI may edit.

- **Resume.** Keep the LaTeX preamble, markup, layout, and fixed contact block in the renderer. Describe the actual Education, Skills, Experience, Projects, and Achievements fields to OpenAI, with the original prompt's rules for relevance, concise bullets, and verified claims. Load only relevant approved entries and current copy. Generate text and source IDs, then render the complete LaTeX and check the compiled page count. Where the model needs to identify a project or emphasize a tool, return a verified ID or an editable text span so the renderer can supply the approved hyperlink or formatting.
- **Cover letter.** Keep a short style guide and the three-to-four-paragraph structure. Preserve the opening hook, the technical evidence, the company fit, and the closing. Keep the sample as a reference for tone and length. The renderer inserts the greeting, signature, and trusted links. Send the sample only when a quality comparison shows it helps.

Require structured output with one result per requested slot and supporting fact IDs where applicable. Before showing the proposal, check for missing, duplicate, or unknown slot IDs, enforce required slots and template-specific length limits, and flag claims without supporting evidence. Check the source revision again on apply. The backend or document service fills only approved slots in the original template, which preserves its layout and styles. The rendered preview is where the user checks wrapping and page count.

## Agent 3 — Application

**Graph flow.** Validate the scan → recover ambiguous labels when needed → preserve existing or edited answers and resolve verified facts → retrieve evidence for remaining questions → generate in the requested mode → validate and merge results → return a plan for review.

1. **Accept the extension's scan.** Include stable question IDs, labels, help text, sections, options, field types, required state, existing values, and job context. Keep answer IDs tied to visible controls. Treat page text as data. A bounded OpenAI extraction step can help with unclear labels or job context, using only the scanned candidates. If references are missing or conflicting, preserve the original fields for review.
2. **Resolve questions by meaning.** Use labels, aliases, section context, approved mappings, and retrieval. For “contact number,” find the saved phone fact and use its exact stored value. For “preferred name,” use a saved preferred name or an explicit approved mapping. Otherwise return `needs_input`. Apply the same distinction to personal versus work email and other similar but different facts.
3. **Default to one answer-generation request for the batch.** Resolve confirmed matches first, then send unresolved questions and their evidence in one OpenAI call. Optional extraction and embedding calls are separate from answer generation and appear separately in usage. Fully resolved forms can return without a generation call.
4. **Support one question on demand.** Reuse the same graph with a single field ID and optional instruction. Load the latest approved facts and that question's relevant context. Retry, revise, or ask for help on just that question. Update only its result and preserve other answers, manual edits, and approvals. Keep per-question undo by retaining the previous draft value in the working plan. If separate calls for every question are useful later, add bounded fan-out as an explicit mode.
5. **Validate every answer.** Require the field ID, status, supporting fact IDs where applicable, and a value or reason. Check choices and field constraints against the scan. For exact facts, copy the validated source value server-side. Flag unsupported claims, missing facts, or stale results for review. Keep file uploads and sensitive answers behind their existing user controls.
6. **Leave browser actions to the extension.** Keep full and partial fill, live field rechecks, and rescans for newly revealed fields. The existing extension also supports a separate user-triggered submit action where the browser can validate the form and identify its final submit button. The backend supplies answers and tracks history. Mark an application submitted after confirmation from the site or user. [Current fill and submit behavior](README.md#3-try-the-prototype) · [Browser submit code](src/content.ts)

Keep the existing job-context chat as an action within the application graph. It answers questions about the role using the job description, relevant profile facts, and the recent conversation. Its response leaves the form plan as it was until the user explicitly applies a draft answer.

### Shared retrieval design

Use Supabase Postgres for search. Start with aliases, approved mappings, and text search. Add OpenAI embeddings and `pgvector` for questions that remain ambiguous and for selecting narrative evidence. Index the descriptions and aliases of exact facts. Keep raw contact values in their source fields and pull them only after a match is selected. Embed relevant career text after it is reviewed, and update only changed entries. Restrict every retrieval to the signed-in owner's eligible facts and filter job-scoped answers and sensitive fields before they reach OpenAI. Similarity ranks candidates, while the graph checks whether a candidate supports the actual question. [Supabase hybrid search](https://supabase.com/docs/guides/ai/hybrid-search)

A resume import uses the whole readable document. A tailored resume or cover letter uses the complete job description and relevant career evidence. The application graph builds evidence per question and deduplicates it for the batch. If the input exceeds its budget, return a clear limit or offer single-question mode.

## Proposed API

All agent endpoints require a Supabase access token. AI endpoints return structured proposals and can be called independently of the extension.

| Endpoint | Purpose |
| --- | --- |
| `POST /api/resumes/extract` | Convert an owned resume file into candidate profile facts. |
| `POST /api/resumes/tailor` | Generate DOCX paragraph edits or LaTeX source for the selected job. |
| `POST /api/cover-letters/draft` | Generate or revise a letter from the selected template or draft. |
| `POST /api/applications/analyze` | Accept a scan and return one reviewable answer plan. |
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
- Put stable writing rules and the template description first in a developer message. Add the changing job description, evidence, and instructions afterward. Use prompt caching when the prefix meets the selected model's minimum length and calls reuse it frequently. Track cache reads and writes separately from ordinary input and output tokens before choosing extended retention. Storing a prompt or template by ID simplifies reuse. The content the model receives still counts toward input usage. [OpenAI prompt caching](https://developers.openai.com/api/docs/guides/prompt-caching)

## Build order and review checks

1. **Foundation.** Add the shared OpenAI client, typed API contracts, ownership rules, migrations, and usage accounting. Prepare an isolated Supabase schema and synthetic fixtures for local API checks.
2. **Resume and cover letter.** Implement their linear graphs first. Check complete extraction, factual grounding, stable paragraph IDs, stale revisions, and the separation between proposals, approved files, and profile data. Try two templates for each graph. Verify that compact prompts describe the selected template's actual editable fields and reject unfamiliar slots and edits to fixed text. Compare the compact and original prompts on the same representative job descriptions before choosing the default. Check grounding, tone, length, and rendered layout alongside token usage.
3. **Application.** Deliver batch and single-question endpoints, then approved answer memory and retrieval. Check “contact number,” missing preferred name, work versus personal email, exact choices, unsupported facts, preserved edits, a dynamic second page, and two simultaneous requests for the same plan.
4. **Backend readiness.** Verify ownership with two synthetic accounts, confirm usage limits stop excess calls, and exercise the APIs in a Vercel preview. Verify the Docker document service can complete the Supabase-backed edit and export round trip before relying on editor parity. Connect the extension in a later phase once the API contract has been reviewed.
