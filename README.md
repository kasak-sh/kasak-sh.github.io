# kinnari-sharma: personal site

Personal portfolio site for Kinnari Sharma, Lead Backend Engineer. A static page with no
build step (`index.html` plus `demos.js`), hosted on GitHub Pages at https://kasak-sh.github.io/.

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

## Try-it demos

The "Try them here" panel in the open-source section is driven by `demos.js`: three small
JavaScript models of the libraries' rules (idempotency key, payout reconciler, outbox). They
are models written for this page, not the libraries' own code, and the page says so.

The models are kept free of the DOM so they can be tested:

```sh
node --test
```

`demos.test.js` pins the reconciler model to the real tool's output for the default files,
and runs the outbox model through 1,200 seeded failure-and-crash runs. Run it after any
change to `demos.js`.

## Local preview

```sh
python3 -m http.server 4173
```

Then open http://localhost:4173/.
