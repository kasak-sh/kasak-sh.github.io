# kinnari-sharma: personal site

Personal portfolio site for Kinnari Sharma, Lead Backend Engineer. One self-contained
`index.html` (no build step), hosted on GitHub Pages at https://kasak-sh.github.io/.

## Editing

Content and styles both live in `index.html`. The page is organised as:

1. Introduction (headline, quick facts, four numbers)
2. About
3. Experience (a timeline, most recent first)
4. Open source
5. Selected work
6. Skills
7. Background (education, languages, location)
8. Contact

The section list appears twice in the markup: `.rail` (desktop side index) and `.strip`
(phone header). Add a new section to both, and give the `<section>` a matching `id`.

Edit, commit, push; GitHub Pages redeploys within a minute or two.

To update the downloadable résumé, replace `Kinnari_Sharma_Resume.pdf` with a new export
(keep the same filename so the links keep working). The published PDF deliberately has no
phone number.

## Local preview

```sh
python3 -m http.server 4173
```

Then open http://localhost:4173/.
