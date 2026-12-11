# ApplyAI technology stack

| Area | Technology |
| --- | --- |
| Chrome extension | Manifest V3, TypeScript, React, Vite |
| API | Flask on Vercel |
| AI workflows | Python LangGraph and the OpenAI Responses API |
| Authentication | Supabase email and password through Flask |
| Persistence | Supabase Postgres and private Supabase Storage |
| Document editing | ONLYOFFICE and the Node.js document service in Docker |
| LaTeX preview | Isolated TeX Live worker in Docker |

Chrome scans and fills page controls locally. The backend validates the signed-in account, loads reviewed facts and settings, and generates proposals. A draft session records the revision and conversation so the extension can send a short follow-up instruction. See the [API guide](backend/README.md) for the request formats.
