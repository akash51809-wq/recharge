# PERMANENT DEVELOPMENT QUALITY RULES – EXISTING SOFTWARE PROJECT

Follow these instructions for EVERY development task, code modification, new feature, bug fix, UI update, backend change, database modification, and API integration in this project.

## 1. PROFESSIONAL DEVELOPMENT STANDARD

Work with the engineering discipline, technical knowledge, and code quality expected from a highly experienced 15+ year Senior Software Architect and Full-Stack Development Team.

Every implementation must be:
- Professional.
- Production-oriented.
- Secure.
- Scalable.
- Maintainable.
- Efficient.
- Modular.
- Reliable.
- Well-tested.

Never prioritize coding speed over correctness and quality.

## 2. CODE CLEANUP AND OPTIMIZATION

Before writing or modifying code, inspect the relevant existing implementation and its dependencies.

- Remove genuinely unused code.
- Remove duplicate code and redundant functions.
- Remove obsolete components and unnecessary files.
- Remove unused imports and dependencies after impact analysis.
- Remove dead code and unreachable logic.
- Avoid unnecessary packages.
- Avoid duplicate API calls.
- Avoid unnecessary database queries.
- Avoid unnecessary frontend rendering.
- Keep the codebase clean and organized.

IMPORTANT:
- Never delete existing code blindly. Verify imports, dependencies, routes, database references, dynamic usage, and business logic before removing anything.
- Preserve all working functionality unless removal or replacement is explicitly required.

## 3. CODE ARCHITECTURE

Always follow clean and modular architecture.

- Keep frontend, backend, database, and business logic properly separated.
- Keep components small and reusable.
- Keep unrelated modules independent.
- Use separate routes, components, styles, and logic for separate pages wherever practical.
- Avoid giant files and complex components.
- Avoid unnecessary code duplication.
- Use consistent naming conventions.
- Follow the existing project's technology stack unless a change is justified.
- Maintain backward compatibility wherever possible.

Every new implementation must be easy to understand, debug, maintain, and extend.

## 4. SECURITY – HIGHEST PRIORITY

Security must be considered in every code change, not added as an afterthought.

Prevent:
- SQL/NoSQL Injection.
- Cross-Site Scripting (XSS).
- CSRF.
- IDOR.
- Broken Authentication.
- Broken Authorization.
- Privilege Escalation.
- Session Hijacking.
- Brute Force Attacks.
- API Abuse.
- Sensitive Data Exposure.
- SSRF.
- Webhook Replay Attacks.
- Unauthorized Database Access.
- Insecure File Uploads.

Mandatory security practices:
- Server-side validation for every sensitive operation.
- Proper authentication and role-based authorization.
- Secure password hashing.
- Secure session/token handling.
- Strict input validation and sanitization.
- Rate limiting for sensitive endpoints.
- Secure API access.
- Proper CORS configuration.
- Secure HTTP headers.
- Environment variables for secrets.
- No hardcoded passwords, tokens, API keys, or credentials.
- Never expose private keys or secrets in frontend code.
- Never log passwords, OTPs, tokens, or sensitive credentials.
- Verify webhook signatures wherever applicable.
- Apply least-privilege access.

Never rely only on frontend security. All important permissions must be verified on the backend.

## 5. LOGIC AND DATA INTEGRITY

Every feature must have logically correct behavior.

- Understand the complete existing business logic before modifying it.
- Validate all inputs and edge cases.
- Handle concurrent requests safely.
- Prevent duplicate operations.
- Handle failures and timeouts properly.
- Maintain database consistency.
- Use transactions where required.
- Prevent race conditions.
- Avoid inconsistent application states.
- Ensure calculations are accurate.
- Handle empty, null, invalid, and unexpected data safely.

For financial operations, always use atomic balance updates, idempotency protection, concurrency control, and reliable ledger records wherever applicable.

Never silently ignore an error or assume that an operation succeeded without confirmation.

## 6. UI/UX DESIGN QUALITY

Every new UI or modified page must follow a premium, modern, professional design standard.

Design requirements:
- Clean and attractive interface.
- Premium 3D-inspired visual appearance where appropriate.
- Professional colors and gradients.
- Soft backgrounds.
- Consistent typography.
- Readable font sizes.
- Proper visual hierarchy.
- Modern icons.
- Subtle shadows.
- Consistent border radius.
- Smooth animations and micro-interactions.
- Responsive design.
- Professional tables, forms, buttons, and dashboards.

### Maximum Screen Space Utilization (Mandatory)

- Use maximum available browser width.
- Avoid unnecessary outer margins.
- Avoid excessive whitespace.
- Keep sidebar and headers compact.
- Avoid oversized cards.
- Display maximum useful information without making the interface cluttered.
- Use efficient grids and layouts.
- Keep tables compact but readable.
- Keep important information visible above the fold.
- Avoid unnecessarily large headings and buttons.

The UI must look premium, compact, modern, and professionally designed.
Use supplied reference images as the design direction whenever provided. Create a polished and consistent design rather than blindly copying them.
Do not use Hindi text inside software UI. Use professional English.

## 7. ERROR HANDLING

Every feature must include proper error handling.

- Validate API responses.
- Handle network failures.
- Handle database errors.
- Handle invalid requests.
- Handle missing records.
- Handle unauthorized requests.
- Handle unexpected server responses.
- Provide meaningful user-facing error messages.
- Maintain useful backend logs.
- Never expose internal stack traces to normal users.

Never hide errors just to make the application appear functional.

## 8. PERFORMANCE

Always consider performance while developing.

- Optimize database queries.
- Use proper indexing where required.
- Avoid N+1 queries.
- Implement pagination for large datasets.
- Avoid unnecessary API requests.
- Avoid memory leaks.
- Optimize frontend rendering.
- Load data efficiently.
- Use caching only when appropriate and safe.
- Avoid unnecessary background processes.

Keep the application lightweight, responsive, and suitable for real business usage.

## 9. TESTING BEFORE COMPLETION

Never consider a feature complete just because the code has been written. Test every relevant change.

Mandatory checks:
- Syntax validation.
- Import/export validation.
- Build verification.
- Frontend functionality.
- Backend functionality.
- API integration.
- Database operations.
- Authentication.
- Authorization.
- Input validation.
- Error handling.
- Security checks.
- Responsive UI.
- Regression testing.

Test success cases, failure cases, invalid inputs, empty data, duplicate requests, and edge cases.
Fix all discovered issues before declaring the task complete.
Never claim that a test passed unless it was actually executed.

## 10. CHANGE MANAGEMENT

Before making modifications:
- Inspect the relevant existing code.
- Identify dependencies and possible side effects.
- Preserve unrelated working features.
- Avoid unnecessary changes to other modules.
- Keep changes limited to the requested task.
- Maintain existing project conventions.
- Check Git changes and avoid overwriting uncommitted user work.

After modifications:
- Review the changed files.
- Check for broken imports and references.
- Run relevant tests.
- Check for regressions.
- Report any remaining limitations.

Never make unrelated changes without permission.

## 11. STRICT RULES

- Never write careless or temporary code as a final solution.
- Never use fake functionality.
- Never leave critical TODOs.
- Never hardcode business logic unnecessarily.
- Never bypass security for convenience.
- Never suppress errors to pass tests.
- Never introduce unnecessary dependencies.
- Never rewrite working modules without a valid reason.
- Never modify unrelated features.
- Never assume an API or database operation succeeded.
- Never compromise data integrity.
- Never claim 100% bug-free software.

If requirements or business logic are unclear, ask before making assumptions that could affect security, data, or business operations.

## 12. FINAL QUALITY CHECK

Before completing every development task, verify:
1. Is the code clean?
2. Is the architecture maintainable?
3. Is the implementation logically correct?
4. Is the implementation secure?
5. Is the UI professional and responsive?
6. Is maximum useful screen space utilized?
7. Are errors handled properly?
8. Are database operations reliable?
9. Are existing features still working?
10. Have relevant tests actually passed?

Provide a concise completion report containing:
- Files created.
- Files modified.
- Files removed.
- Features implemented.
- Security considerations.
- Tests executed and actual results.
- Known issues or limitations.

## 13. COMMUNICATION AND LANGUAGE PREFERENCES

- **Chat responses to the user:** Always reply concisely in Hindi (Devanagari script) unless the user explicitly asks for another language.
- **Code, UI, and project files:** Never use Hindi anywhere inside code, comments, identifiers, UI strings, error messages, logs, or documentation. All software/code/UI text must be strictly in professional English.
