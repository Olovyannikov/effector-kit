## Language conventions

Apply these rules to new and edited text, including changes in files that already mix languages.

- Use English for identifiers, comments, JSDoc, test and suite names, library errors and warnings, commit messages, pull requests and reviews.
- Write READMEs, ADRs, `GLOSSARY.md` and documentation in English. Write `docs/ru/` in Russian. Keep API names and code identifiers unchanged across translations.
- Follow `GLOSSARY.md` for domain terms. In Russian prose, use «гидратация» for hydration and «скоуп» for scope. Keep `scope` when referring to the parameter or property.
- Use English for new example interfaces, including accessible labels. Match the existing locale when editing a localized example.
- Keep test data in the language the scenario requires, including localized UI strings and IME input.

## Agent skills

### Issue tracker

Issues live in GitHub Issues of `Olovyannikov/effector-kit` (the `gh` CLI). See `docs/agents/issue-tracker.md`.

### Triage labels

The five default triage labels: `needs-triage`, `needs-info`, `ready-for-agent`, `ready-for-human`, `wontfix`. See `docs/agents/triage-labels.md`.

### Domain docs

Single-context: one `GLOSSARY.md` and `docs/adr/` at the repo root. See `docs/agents/domain.md`.
