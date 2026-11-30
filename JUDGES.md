# Try ApplyAI

This package is ready to run. Firebase and AI are already configured; you do not need API keys, Firebase Console access, Node.js, or a Python server.

1. Extract the ZIP and keep the extracted folder on your computer.
2. Open `chrome://extensions` in desktop Chrome and enable **Developer mode**.
3. Click **Load unpacked** and select the extracted `dist` folder containing `manifest.json`.
4. Open ApplyAI from Chrome's Extensions menu and sign in with your Google account.
5. Add and review your profile, resume, and standing answers in the dashboard.
6. Open a job application and click the ApplyAI toolbar icon. Approve access to that job site when Chrome asks.
7. Enable **Allow cloud AI** if you want to send your application context to Gemini, then click **Autofill**. It captures the page, uses an AI extraction stage to understand its job description and questions, prepares the answer plan, and fills the form. Large pages are extracted in sections. Available on-device AI is used when the section fits; otherwise approved cloud AI handles it.
8. Check the filled application on the job site. Questions needing attention have a thin outline; expand **unresolved questions** in ApplyAI to see only those questions and their reasons. Submission is a separate action.

Enable **Show steps** before Autofill to watch the extension scroll, type, open choices and select answers. Pause/Resume and Stop take effect between questions.

After Autofill, use the small robot beside an editable question to request a correction. Keep the ApplyAI side panel open and cloud AI enabled. Each question chat continues the same application conversation; a correction updates only that question. Use Undo in the chat to restore the previous answer. Application chat context is saved in this browser session.

App Check registration is already included for this private demo. No copy-token or Firebase setup step is needed. If a connection fails, use **Check AI connection** and share its error message with the demo organizer.

Keep career facts such as work history, skills and projects in your dashboard profile; application AI uses those reviewed facts and does not send resume text. When the JD is unavailable, AI can still write profile-supported answers about projects, technical challenges and professional interests, while avoiding unsupported company-specific claims. Questions needing facts you have not supplied are flagged for your input. Use the question chat to supply an additional narrative fact; chat and Autofill use the same evidence and field checks. Questions asking for something not on your resume need an explicit extra fact because the raw resume is not sent. Enable voluntary-answer sharing in the profile if you want saved pronouns or demographic answers filled. A saved PDF is used only for a resume-upload field; cover letters and other uploads may need manual completion on the application page.

Empty optional questions are listed separately under **optional questions left blank**. They do not increase the attention count or receive warning outlines. Required missing answers and attempted fills that failed still need attention.

For an update, replace the files in the same extracted folder containing `manifest.json`, then click **Reload** on ApplyAI in `chrome://extensions`. Refresh the application page before trying Autofill again so Chrome uses the updated page script.

For troubleshooting, run Autofill and click **Copy diagnostic logs** in the extension panel. Share the copied text with the organizer. The last 600 events are kept for this browser session, with a run ID for each Autofill attempt. Logs identify saved-fact mappings, AI omissions/rejections, the single recovery request, and browser fill outcomes. Saved answer values, resume contents, credentials and raw AI responses are excluded.

This is a private hackathon demo build containing a development App Check credential. Share it directly with judges; do not publish the ZIP or its compiled files. The organizer can revoke that credential after judging.
